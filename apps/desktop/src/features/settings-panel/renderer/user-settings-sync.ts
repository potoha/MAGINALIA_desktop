/**
 * User-scope renderer sync (U3, SET-08): startup hydrate, change mirroring and
 * the one-time legacy migration, written against SettingsPanelPort.
 *
 * - The user file is canonical. Hydrate flows file -> registry / keybindings;
 *   later registry or keybinding changes are mirrored back as diffs.
 * - Migration runs only when load reports `missing`, and migrateUser is called
 *   at most once per sync object. The legacy localStorage keys are never
 *   removed or re-imported.
 * - Corrupt / unsupported-version / unavailable results never throw: they are
 *   returned in the state so a later UI can notify the user (U6).
 *
 * Keybinding overrides that persist are those that bind a command to a chord
 * different from its default. An explicit "unbound" override has no
 * representation in the file contract (string values only) and is reported in
 * `unsyncedKeybindingIds` instead of being written.
 */
import type { KeybindingService } from "../../../renderer/keybinding-service";
import type { SettingPrimitive } from "../shared/settings-schema";
import type { SettingsPanelPort } from "./settings-port";
import { ValueScopeSync, type SettingsRegistryLike } from "./value-sync";

export type KeybindingsLike = Pick<KeybindingService, "listBindings" | "setBinding" | "resetBinding" | "onDidChange">;

export type UserSyncLoad = "pending" | "ok" | "missing" | "recovered" | "unsupported-version" | "unavailable";
export type UserSyncMigration =
  | "not-attempted"
  | "not-needed"
  | "migrated"
  | "skipped-exists"
  | "skipped-quarantined"
  | "failed";
export type UserSyncWrites =
  | { readonly kind: "enabled" }
  /** No write is sent; in-memory values stay in effect. */
  | { readonly kind: "refused"; readonly reason: "unsupported-version" | "unavailable" | "migration-failed" }
  /** The last write failed; the next change retries the full pending diff. */
  | { readonly kind: "failed"; readonly code: string; readonly message: string };

export type UserSyncNoticeCode =
  | "settings-recovered"
  | "settings-unsupported-version"
  | "settings-unavailable"
  | "migration-failed"
  | "write-failed"
  | "values-rejected";

export interface UserSyncState {
  readonly hydrated: boolean;
  readonly load: UserSyncLoad;
  readonly migration: UserSyncMigration;
  readonly writes: UserSyncWrites;
  readonly droppedEntries: number;
  readonly quarantinedAs?: string;
  readonly unsupportedVersion?: number;
  /** Setting ids / command ids from the file that this build could not apply. */
  readonly rejectedIds: readonly string[];
  /** Commands unbound by the user; not representable in the file. */
  readonly unsyncedKeybindingIds: readonly string[];
  readonly notices: readonly UserSyncNoticeCode[];
}

export interface UserSettingsSyncOptions {
  readonly port: SettingsPanelPort;
  readonly registry: SettingsRegistryLike;
  /** Omit to sync values only. Commands must already be registered when hydrate() runs. */
  readonly keybindings?: KeybindingsLike;
}

export interface UserSettingsSync {
  /** Idempotent: a second call returns the first result and does not migrate again. */
  hydrate(): Promise<UserSyncState>;
  getState(): UserSyncState;
  /** Resolves after every write queued so far has settled. */
  flush(): Promise<void>;
  onDidChange(listener: () => void): () => void;
  dispose(): void;
}

type CoreState = Omit<UserSyncState, "notices" | "rejectedIds" | "unsyncedKeybindingIds">;

function messageOf(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : "The settings service is unavailable.";
}

function deriveNotices(core: CoreState, rejectedCount: number): readonly UserSyncNoticeCode[] {
  const notices: UserSyncNoticeCode[] = [];
  if (core.load === "recovered") notices.push("settings-recovered");
  if (core.load === "unsupported-version") notices.push("settings-unsupported-version");
  if (core.load === "unavailable") notices.push("settings-unavailable");
  if (core.migration === "failed") notices.push("migration-failed");
  if (core.writes.kind === "failed") notices.push("write-failed");
  if (rejectedCount > 0) notices.push("values-rejected");
  return notices;
}

export function createUserSettingsSync(options: UserSettingsSyncOptions): UserSettingsSync {
  const { port, registry, keybindings } = options;
  const values = new ValueScopeSync(registry, "user");
  const listeners = new Set<() => void>();
  let keybindingBaseline: Record<string, string> = {};
  let keybindingRejected: string[] = [];
  /** Commands whose file override has been applied (or tried) here; only these may be deleted from the file. */
  const appliedBindingIds = new Set<string>();
  /** Command ids main refused, mapped to the binding that was refused. */
  const excludedBindings = new Map<string, string>();
  let hydratePromise: Promise<UserSyncState> | null = null;
  let applyingKeybindings = false;
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;
  let core: CoreState = {
    hydrated: false,
    load: "pending",
    migration: "not-attempted",
    writes: { kind: "refused", reason: "unavailable" },
    droppedEntries: 0
  };

  function currentKeybindings(): { overrides: Record<string, string>; unbound: string[]; registered: Set<string> } {
    const overrides: Record<string, string> = {};
    const unbound: string[] = [];
    const registered = new Set<string>();
    for (const entry of keybindings?.listBindings({}, true) ?? []) {
      registered.add(entry.commandId);
      if (entry.keybinding === entry.defaultKeybinding) continue;
      if (entry.keybinding === null) unbound.push(entry.commandId);
      else overrides[entry.commandId] = entry.keybinding;
    }
    return { overrides, unbound, registered };
  }

  function getState(): UserSyncState {
    const rejectedIds = [...new Set([...values.rejectedIds, ...values.excludedIds, ...keybindingRejected, ...excludedBindings.keys()])];
    return Object.freeze({
      ...core,
      rejectedIds: Object.freeze(rejectedIds),
      unsyncedKeybindingIds: Object.freeze(currentKeybindings().unbound),
      notices: Object.freeze(deriveNotices(core, rejectedIds.length))
    });
  }

  function emit(): void {
    for (const listener of listeners) {
      try { listener(); } catch { /* a state observer cannot break sync */ }
    }
  }

  function setCore(next: Partial<CoreState>): void {
    core = { ...core, ...next };
    emit();
  }

  /**
   * Make the listed commands match `overrides` (absent => default). Resets run first, then overrides in command-id
   * order, each taking its chord with "replace" (the previous holder, e.g. a default owner, is nulled). Applying in
   * id order makes a chord claimed twice in the file resolve the same way whatever the file or registration order
   * (the later id keeps it). Repeats so swapped chords can settle; returns the ids that could not be applied, plus
   * file-backed commands that lost their chord to another one (kept out of the baseline so the file entry is not deleted).
   */
  function applyBindingsFor(ids: readonly string[], overrides: Readonly<Record<string, string>>): string[] {
    if (keybindings === undefined) return [];
    applyingKeybindings = true;
    const displaced = new Set<string>();
    let pending = [...ids].sort((left, right) => {
      const leftReset = overrides[left] === undefined ? 0 : 1;
      const rightReset = overrides[right] === undefined ? 0 : 1;
      return leftReset - rightReset || (left < right ? 1 : left > right ? -1 : 0);
    });
    try {
      for (let pass = 0; pass < 4 && pending.length > 0; pass += 1) {
        const failed: string[] = [];
        for (const id of pending) {
          const before = keybindings.listBindings({}, true);
          const entry = before.find((candidate) => candidate.commandId === id);
          if (entry === undefined) continue;
          const wanted = overrides[id];
          if (entry.keybinding === (wanted ?? entry.defaultKeybinding)) continue;
          const result = wanted === undefined ? keybindings.resetBinding(id) : keybindings.setBinding(id, wanted, "replace");
          if (result.kind !== "updated") {
            failed.push(id);
            continue;
          }
          if (wanted === undefined) continue;
          const after = new Map(keybindings.listBindings({}, true).map((candidate) => [candidate.commandId, candidate.keybinding]));
          for (const candidate of before) {
            if (candidate.commandId !== id && candidate.keybinding !== null && after.get(candidate.commandId) === null) {
              displaced.add(candidate.commandId);
            }
          }
        }
        pending = failed;
      }
      const current = new Map(keybindings.listBindings({}, true).map((candidate) => [candidate.commandId, candidate.keybinding]));
      for (const id of displaced) {
        if (overrides[id] !== undefined && current.get(id) !== overrides[id] && !pending.includes(id)) pending.push(id);
      }
    } finally {
      applyingKeybindings = false;
    }
    return pending;
  }

  /** Make keybindings equal `overrides` (absent => default) and adopt them as the baseline. */
  function applyKeybindings(overrides: Readonly<Record<string, string>>, keptLocal: Readonly<Record<string, string>> = {}): void {
    keybindingRejected = [];
    keybindingBaseline = {};
    appliedBindingIds.clear();
    excludedBindings.clear();
    if (keybindings === undefined) return;
    const registered = [...currentKeybindings().registered];
    keybindingRejected = applyBindingsFor(registered, overrides);
    for (const id of registered) appliedBindingIds.add(id);
    keybindingBaseline = Object.fromEntries(Object.entries(overrides).filter(([id]) => !keybindingRejected.includes(id)));
    // Local bindings that main refused to save keep driving this session.
    const kept = Object.keys(keptLocal).filter((id) => appliedBindingIds.has(id));
    if (kept.length > 0) {
      const stillFailing = applyBindingsFor(kept, keptLocal);
      for (const id of kept) {
        if (!stillFailing.includes(id)) excludedBindings.set(id, keptLocal[id] as string);
      }
    }
  }

  /** Apply file overrides to commands registered after hydrate; other commands are untouched. */
  function adoptNewlyRegisteredBindings(): void {
    if (keybindings === undefined) return;
    const { registered } = currentKeybindings();
    for (const id of [...appliedBindingIds]) {
      if (!registered.has(id)) appliedBindingIds.delete(id);
    }
    const fresh = [...registered].filter((id) => !appliedBindingIds.has(id));
    if (fresh.length === 0) return;
    const failed = applyBindingsFor(fresh, keybindingBaseline);
    for (const id of fresh) appliedBindingIds.add(id);
    for (const id of failed) {
      keybindingRejected.push(id);
      delete keybindingBaseline[id];
    }
  }

  function keybindingChanges(): Record<string, string | null> {
    const changes: Record<string, string | null> = {};
    if (keybindings === undefined) return changes;
    const { overrides, registered } = currentKeybindings();
    for (const [id, binding] of Object.entries(overrides)) {
      if (!appliedBindingIds.has(id)) continue;
      if (excludedBindings.has(id)) {
        if (excludedBindings.get(id) === binding) continue;
        excludedBindings.delete(id);
      }
      if (keybindingBaseline[id] !== binding) changes[id] = binding;
    }
    for (const id of [...excludedBindings.keys()]) {
      if (overrides[id] === undefined) excludedBindings.delete(id);
    }
    for (const id of Object.keys(keybindingBaseline)) {
      if (registered.has(id) && appliedBindingIds.has(id) && overrides[id] === undefined) changes[id] = null;
    }
    return changes;
  }

  function foldSavedBindings(sent: Record<string, string | null>): void {
    const next = { ...keybindingBaseline };
    for (const [id, binding] of Object.entries(sent)) {
      if (binding === null) delete next[id];
      else next[id] = binding;
    }
    keybindingBaseline = next;
  }

  async function writePending(): Promise<void> {
    // A refusal excludes the offending ids and resends the rest straight away.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (disposed || !core.hydrated || core.writes.kind === "refused") return;
      const valueChanges = values.pendingChanges();
      const bindingChanges = keybindingChanges();
      const hasValues = Object.keys(valueChanges).length > 0;
      const hasBindings = Object.keys(bindingChanges).length > 0;
      if (!hasValues && !hasBindings) return;
      let result;
      try {
        result = await port.update({
          scope: "user",
          ...(hasValues ? { values: valueChanges } : {}),
          ...(hasBindings ? { keybindings: bindingChanges } : {})
        });
      } catch (error: unknown) {
        setCore({ writes: { kind: "failed", code: "settings-unavailable", message: messageOf(error) } });
        return;
      }
      if (result.kind === "saved") {
        if (result.quarantinedAs === undefined) {
          values.acceptSaved(valueChanges);
          foldSavedBindings(bindingChanges);
          setCore({ writes: { kind: "enabled" } });
          return;
        }
        // A corrupt file was set aside before this write: the saved file holds only
        // this diff, so everything else is resent from the registry / keybindings.
        values.resetBaseline(result.values);
        keybindingBaseline = { ...result.keybindingOverrides };
        setCore({ writes: { kind: "enabled" } });
        continue;
      }
      if (result.code === "unsupported-version") {
        setCore({ load: "unsupported-version", writes: { kind: "refused", reason: "unsupported-version" } });
        return;
      }
      const refusedIds = result.code === "rejected-machine-path" ? (result.ids ?? []) : [];
      const refusedValues = refusedIds.filter((id) => id in valueChanges);
      const refusedBindings = refusedIds.filter((id) => id in bindingChanges);
      if (refusedValues.length === 0 && refusedBindings.length === 0) {
        setCore({ writes: { kind: "failed", code: result.code, message: result.message } });
        return;
      }
      // Exclude the values that were sent, not the current ones (they may have changed meanwhile).
      const sentValues = Object.fromEntries(refusedValues.map((id) => [id, valueChanges[id] as SettingPrimitive | null]));
      let excludedCount = values.exclude(sentValues).length;
      for (const id of refusedBindings) {
        const sentBinding = bindingChanges[id];
        if (typeof sentBinding !== "string") continue;
        excludedBindings.set(id, sentBinding);
        excludedCount += 1;
      }
      if (excludedCount < refusedValues.length + refusedBindings.length) {
        setCore({ writes: { kind: "failed", code: result.code, message: result.message } });
        return;
      }
      emit();
    }
  }

  function onSourceChange(): void {
    if (disposed || !core.hydrated || values.isApplying || applyingKeybindings) return;
    if (values.hasUnappliedIds()) values.adoptNewlyRegistered();
    adoptNewlyRegisteredBindings();
    chain = chain.then(writePending).catch(() => undefined);
  }

  interface MigrationResult {
    migration: UserSyncMigration;
    values?: Readonly<Record<string, SettingPrimitive>>;
    overrides?: Readonly<Record<string, string>>;
    /** Legacy entries main refused (machine paths): kept for this session, never written. */
    keptValues?: Record<string, SettingPrimitive>;
    keptOverrides?: Record<string, string>;
  }

  async function migrateOnce(): Promise<MigrationResult> {
    let snapshotValues = values.snapshotNonDefault();
    let snapshotBindings = currentKeybindings().overrides;
    let keptValues: Record<string, SettingPrimitive> = {};
    let keptOverrides: Record<string, string> = {};
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const outcome = await port.migrateUser({ values: snapshotValues, keybindings: snapshotBindings });
        if (outcome.kind === "migrated") {
          return { migration: "migrated", values: outcome.values, overrides: outcome.keybindingOverrides, keptValues, keptOverrides };
        }
        if (outcome.kind === "skipped") {
          if (outcome.reason === "quarantined") return { migration: "skipped-quarantined" };
          // The file appeared between load and migrate: adopt it, never re-import.
          try {
            const reloaded = await port.load({ scope: "user" });
            if (reloaded.kind === "loaded" && reloaded.status === "ok") {
              return { migration: "skipped-exists", values: reloaded.values, overrides: reloaded.keybindingOverrides };
            }
          } catch { /* the file state is unknown: treated as a failed migration */ }
          return { migration: "failed" };
        }
        // A refused path is retried once without the offending entries; the file is still created.
        const refused = new Set(outcome.code === "rejected-machine-path" ? (outcome.ids ?? []) : []);
        if (attempt > 0 || refused.size === 0) break;
        const dropValues = Object.keys(snapshotValues).filter((id) => refused.has(id));
        const dropBindings = Object.keys(snapshotBindings).filter((id) => refused.has(id));
        if (dropValues.length === 0 && dropBindings.length === 0) break;
        keptValues = Object.fromEntries(dropValues.map((id) => [id, snapshotValues[id] as SettingPrimitive]));
        keptOverrides = Object.fromEntries(dropBindings.map((id) => [id, snapshotBindings[id] as string]));
        snapshotValues = Object.fromEntries(Object.entries(snapshotValues).filter(([id]) => !refused.has(id)));
        snapshotBindings = Object.fromEntries(Object.entries(snapshotBindings).filter(([id]) => !refused.has(id)));
      }
    } catch { /* falls through to failed */ }
    return { migration: "failed" };
  }

  async function runHydrate(): Promise<UserSyncState> {
    let loaded = null;
    try {
      const result = await port.load({ scope: "user" });
      loaded = result.kind === "loaded" ? result : null;
    } catch { /* treated as unavailable */ }
    if (loaded === null) {
      // The file state is unknown: leave the registry as is and refuse writes.
      setCore({ hydrated: true, load: "unavailable", writes: { kind: "refused", reason: "unavailable" } });
      return getState();
    }

    let fileValues: Readonly<Record<string, SettingPrimitive>> = loaded.values;
    let fileBindings: Readonly<Record<string, string>> = loaded.keybindingOverrides;
    let migration: UserSyncMigration = "not-needed";
    let keptValues: Record<string, SettingPrimitive> = {};
    let keptOverrides: Record<string, string> = {};
    let writes: UserSyncWrites = loaded.status === "unsupported-version"
      ? { kind: "refused", reason: "unsupported-version" }
      : { kind: "enabled" };

    if (loaded.status === "missing") {
      const migrated = await migrateOnce();
      migration = migrated.migration;
      if (migrated.values !== undefined) fileValues = migrated.values;
      if (migrated.overrides !== undefined) fileBindings = migrated.overrides;
      keptValues = migrated.keptValues ?? {};
      keptOverrides = migrated.keptOverrides ?? {};
      // Without the file, writing only diffs would drop the legacy values for good.
      if (migration === "failed") writes = { kind: "refused", reason: "migration-failed" };
    }

    if (migration === "failed") {
      // The legacy cache keeps driving this session; the next start retries.
      values.adopt(values.snapshotNonDefault());
      keybindingBaseline = {};
      appliedBindingIds.clear();
      excludedBindings.clear();
    } else {
      values.adopt(fileValues, keptValues);
      applyKeybindings(fileBindings, keptOverrides);
    }
    setCore({
      hydrated: true,
      load: loaded.status,
      migration,
      writes,
      droppedEntries: loaded.droppedEntries,
      ...(loaded.quarantinedAs === undefined ? {} : { quarantinedAs: loaded.quarantinedAs }),
      ...(loaded.unsupportedVersion === undefined ? {} : { unsupportedVersion: loaded.unsupportedVersion })
    });
    return getState();
  }

  const unsubscribers = [registry.onDidChange(onSourceChange), keybindings?.onDidChange(onSourceChange)];

  return {
    hydrate: () => {
      hydratePromise ??= runHydrate();
      return hydratePromise;
    },
    getState,
    flush: () => chain,
    onDidChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      disposed = true;
      for (const unsubscribe of unsubscribers) unsubscribe?.();
      listeners.clear();
    }
  };
}
