/**
 * Project-scope renderer adapter (U3, SET-06, SET-07).
 *
 * The renderer never holds a project path: every request carries the opaque
 * `projectId` and main resolves the root. This adapter hydrates project-scope
 * registry values for the active project, mirrors their changes, creates the
 * settings template, and reports whether project-level actions are available.
 *
 * Availability is derived from the registry every time it is read, so a
 * project-scope setting registered later (or a project change) updates it.
 */
import type {
  SettingsPanelCreateProjectTemplateResult,
  SettingsPanelTemplateDefinition
} from "../shared/ipc-contract";
import type { SettingPrimitive } from "../shared/settings-schema";
import type { SettingsPanelPort } from "./settings-port";
import { ValueScopeSync, type SettingsRegistryLike } from "./value-sync";

export type ProjectSyncLoad = "idle" | "ok" | "missing" | "recovered" | "unsupported-version" | "unavailable";

/** Why project actions (reset, template creation) are disabled; null when enabled. */
export type ProjectActionDisabledReason =
  | "no-project"
  | "no-project-settings"
  | "settings-unsupported-version"
  | "settings-unavailable";

export type ProjectSyncWrites =
  | { readonly kind: "enabled" }
  | { readonly kind: "refused"; readonly reason: "no-project" | "unsupported-version" | "unavailable" }
  | { readonly kind: "failed"; readonly code: string; readonly message: string };

export interface ProjectSyncState {
  readonly projectId: string | null;
  readonly load: ProjectSyncLoad;
  readonly registeredSettingCount: number;
  readonly canCreateTemplate: boolean;
  readonly canResetProject: boolean;
  readonly disabledReason: ProjectActionDisabledReason | null;
  readonly writes: ProjectSyncWrites;
  readonly quarantinedAs?: string;
  readonly droppedEntries: number;
  readonly rejectedIds: readonly string[];
}

export type ProjectTemplateOutcome =
  | { readonly kind: "unavailable"; readonly reason: ProjectActionDisabledReason }
  | { readonly kind: "failed"; readonly message: string }
  | SettingsPanelCreateProjectTemplateResult;

export interface ProjectSettingsAdapterOptions {
  readonly port: SettingsPanelPort;
  readonly registry: SettingsRegistryLike;
}

export interface ProjectSettingsAdapter {
  /** Switch the active project (null: none open). Pending writes of the previous project are flushed first. */
  setProject(projectId: string | null): Promise<ProjectSyncState>;
  getState(): ProjectSyncState;
  flush(): Promise<void>;
  /** Writes `.maginalia/settings.template.json` through main; never overwrites (main reports `exists`). */
  createTemplate(): Promise<ProjectTemplateOutcome>;
  /** Reset every project-scope setting to its default; the mirror persists the removal. No-op when disabled. */
  resetProject(): readonly string[];
  onDidChange(listener: () => void): () => void;
  dispose(): void;
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : "The settings service is unavailable.";
}

export function createProjectSettingsAdapter(options: ProjectSettingsAdapterOptions): ProjectSettingsAdapter {
  const { port, registry } = options;
  const values = new ValueScopeSync(registry, "project");
  const listeners = new Set<() => void>();
  let projectId: string | null = null;
  let hydrated = false;
  let generation = 0;
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;
  let load: ProjectSyncLoad = "idle";
  let writes: ProjectSyncWrites = { kind: "refused", reason: "no-project" };
  let quarantinedAs: string | undefined;
  let droppedEntries = 0;

  function disabledReason(count: number): ProjectActionDisabledReason | null {
    if (projectId === null) return "no-project";
    if (count === 0) return "no-project-settings";
    if (load === "unsupported-version") return "settings-unsupported-version";
    if (load === "unavailable") return "settings-unavailable";
    return null;
  }

  function getState(): ProjectSyncState {
    const count = values.registeredIds().length;
    const reason = disabledReason(count);
    return Object.freeze({
      projectId,
      load,
      registeredSettingCount: count,
      // The template is independent of settings.json, so a bad settings file does not block it.
      canCreateTemplate: projectId !== null && count > 0,
      canResetProject: reason === null,
      disabledReason: reason,
      writes,
      ...(quarantinedAs === undefined ? {} : { quarantinedAs }),
      droppedEntries,
      rejectedIds: Object.freeze([...new Set([...values.rejectedIds, ...values.excludedIds])])
    });
  }

  function emit(): void {
    for (const listener of listeners) {
      try { listener(); } catch { /* a state observer cannot break sync */ }
    }
  }

  async function writePending(id: string): Promise<void> {
    // A refusal excludes the offending ids and resends the rest straight away.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (disposed || id !== projectId || !hydrated || writes.kind === "refused") return;
      const changes = values.pendingChanges();
      if (Object.keys(changes).length === 0) return;
      let again = false;
      try {
        const result = await port.update({ scope: "project", projectId: id, values: changes });
        if (id !== projectId) return;
        if (result.kind === "saved") {
          if (result.quarantinedAs === undefined) {
            values.acceptSaved(changes);
          } else {
            // A corrupt file was set aside before this write: the saved file holds
            // only this diff, so everything else is resent from the registry.
            values.resetBaseline(result.values);
            again = true;
          }
          writes = { kind: "enabled" };
        } else if (result.code === "unsupported-version") {
          load = "unsupported-version";
          writes = { kind: "refused", reason: "unsupported-version" };
        } else {
          const refused = result.code === "rejected-machine-path" ? (result.ids ?? []).filter((key) => key in changes) : [];
          const sent = Object.fromEntries(refused.map((key) => [key, changes[key] as SettingPrimitive | null]));
          if (refused.length > 0 && values.exclude(sent).length === refused.length) {
            again = true;
          } else {
            writes = { kind: "failed", code: result.code, message: result.message };
          }
        }
      } catch (error: unknown) {
        writes = { kind: "failed", code: "settings-unavailable", message: messageOf(error) };
      }
      emit();
      if (!again) return;
    }
  }

  function schedule(): void {
    const id = projectId;
    if (id === null) return;
    chain = chain.then(() => writePending(id)).catch(() => undefined);
  }

  function onRegistryChange(): void {
    if (disposed) return;
    if (projectId !== null && hydrated && !values.isApplying) {
      if (values.hasUnappliedIds()) values.adoptNewlyRegistered();
      schedule();
    }
    // Availability (setting count) is derived from the registry, so observers must refresh.
    emit();
  }

  async function setProject(next: string | null): Promise<ProjectSyncState> {
    await chain;
    generation += 1;
    const mine = generation;
    projectId = next;
    hydrated = false;
    quarantinedAs = undefined;
    droppedEntries = 0;
    if (next === null) {
      load = "idle";
      writes = { kind: "refused", reason: "no-project" };
      values.adopt({});
      emit();
      return getState();
    }
    load = "idle";
    writes = { kind: "refused", reason: "unavailable" };
    let loaded = null;
    try {
      const result = await port.load({ scope: "project", projectId: next });
      loaded = result.kind === "loaded" ? result : null;
    } catch { /* treated as unavailable */ }
    if (mine !== generation) return getState();

    if (loaded === null) {
      load = "unavailable";
      writes = { kind: "refused", reason: "unavailable" };
      // Never leave the previous project's values in the registry.
      values.adopt({});
      hydrated = true;
    } else {
      load = loaded.status;
      droppedEntries = loaded.droppedEntries;
      quarantinedAs = loaded.quarantinedAs;
      writes = loaded.status === "unsupported-version"
        ? { kind: "refused", reason: "unsupported-version" }
        : { kind: "enabled" };
      // Unsupported-version / recovered files carry no values: this project runs on defaults.
      values.adopt(loaded.values);
      hydrated = true;
    }
    emit();
    return getState();
  }

  function resetProject(): readonly string[] {
    if (!getState().canResetProject) return [];
    const ids = values.registeredIds();
    for (const id of ids) {
      const metadata = registry.list().find((setting) => setting.id === id);
      if (metadata !== undefined) registry.setValue(id, metadata.defaultValue);
    }
    return ids;
  }

  async function createTemplate(): Promise<ProjectTemplateOutcome> {
    const state = getState();
    if (projectId === null) return { kind: "unavailable", reason: "no-project" };
    if (!state.canCreateTemplate) return { kind: "unavailable", reason: "no-project-settings" };
    const definitions: SettingsPanelTemplateDefinition[] = registry.list()
      .filter((setting) => setting.scope === "project")
      .map((setting): SettingsPanelTemplateDefinition => setting.type === "enum"
        ? { id: setting.id, scope: "project", type: "enum", defaultValue: setting.defaultValue, options: [...setting.options] }
        : setting.type === "number"
          ? { id: setting.id, scope: "project", type: "number", defaultValue: setting.defaultValue }
          : setting.type === "boolean"
            ? { id: setting.id, scope: "project", type: "boolean", defaultValue: setting.defaultValue }
            : { id: setting.id, scope: "project", type: "string", defaultValue: setting.defaultValue });
    try {
      const result = await port.createProjectTemplate({ projectId, definitions });
      return result;
    } catch (error: unknown) {
      return { kind: "failed", message: messageOf(error) };
    }
  }

  const unsubscribe = registry.onDidChange(onRegistryChange);

  return {
    setProject,
    getState,
    flush: () => chain,
    createTemplate,
    resetProject,
    onDidChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      disposed = true;
      unsubscribe();
      listeners.clear();
    }
  };
}
