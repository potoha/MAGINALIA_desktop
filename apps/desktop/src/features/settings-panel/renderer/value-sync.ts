/**
 * Registry <-> file value synchronisation shared by the user and project
 * adapters (U3). It lays over the public SettingsRegistry API only
 * (list / getValue / setValue / onDidChange); the registry and its adapters
 * stay unchanged. The file is canonical: values flow file -> registry on
 * hydrate, and registry changes are mirrored back as a diff against the last
 * known file contents.
 */
import type { SettingsRegistry } from "../../../renderer/settings-registry";
import type { SettingPrimitive } from "../shared/settings-schema";

export type SettingsRegistryLike = Pick<SettingsRegistry, "list" | "getValue" | "setValue" | "onDidChange">;
export type ValueRecord = Readonly<Record<string, SettingPrimitive>>;
export type ValueChanges = Record<string, SettingPrimitive | null>;
export type SettingScope = "user" | "project";

export class ValueScopeSync {
  /** Last known file contents, including ids this build does not register. */
  private baseline: ValueRecord = {};
  private readonly appliedIds = new Set<string>();
  /** Ids the main process refused (e.g. machine paths), mapped to the value that was refused. */
  private readonly excluded = new Map<string, SettingPrimitive>();
  private applyingDepth = 0;
  private rejected: string[] = [];

  public constructor(private readonly registry: SettingsRegistryLike, public readonly scope: SettingScope) {}

  /** True while this object itself writes into the registry (its change events must be ignored). */
  public get isApplying(): boolean {
    return this.applyingDepth > 0;
  }

  public get rejectedIds(): readonly string[] {
    return this.rejected;
  }

  /** Ids whose current value is held back from writes until the value changes. */
  public get excludedIds(): readonly string[] {
    return [...this.excluded.keys()];
  }

  public registeredIds(): readonly string[] {
    return this.registry.list().filter((setting) => setting.scope === this.scope).map((setting) => setting.id);
  }

  public hasUnappliedIds(): boolean {
    this.forgetUnregistered();
    return this.registeredIds().some((id) => !this.appliedIds.has(id));
  }

  /** Non-default values currently in the registry (the legacy snapshot used for migration). */
  public snapshotNonDefault(): Record<string, SettingPrimitive> {
    const snapshot: Record<string, SettingPrimitive> = {};
    for (const setting of this.registry.list()) {
      if (setting.scope !== this.scope) continue;
      const read = this.registry.getValue(setting.id);
      if (read.kind === "value" && read.value !== setting.defaultValue) snapshot[setting.id] = read.value;
    }
    return snapshot;
  }

  /** Make the registry reflect `values` (absent => default) and adopt them as the new baseline. */
  public adopt(values: ValueRecord, keptLocal: ValueRecord = {}): void {
    this.rejected = [];
    this.excluded.clear();
    this.appliedIds.clear();
    this.baseline = { ...values };
    this.applyTo(this.registeredIds(), values);
    // Local values that could not be saved (refused by main) keep driving this session.
    const keptIds = Object.keys(keptLocal).filter((id) => this.appliedIds.has(id));
    this.applyTo(keptIds, keptLocal);
    for (const id of keptIds) {
      const read = this.registry.getValue(id);
      if (read.kind === "value") this.excluded.set(id, read.value as SettingPrimitive);
    }
  }

  /** Apply file values for settings registered after the last adopt(); other settings are untouched. */
  public adoptNewlyRegistered(): void {
    this.forgetUnregistered();
    const fresh = this.registeredIds().filter((id) => !this.appliedIds.has(id));
    if (fresh.length > 0) this.applyTo(fresh, this.baseline);
  }

  /** Registry values that differ from the baseline; null removes the entry. */
  public pendingChanges(): ValueChanges {
    const changes: ValueChanges = {};
    for (const setting of this.registry.list()) {
      if (setting.scope !== this.scope || !this.appliedIds.has(setting.id)) continue;
      const read = this.registry.getValue(setting.id);
      if (read.kind !== "value") continue;
      if (this.excluded.has(setting.id)) {
        if (this.excluded.get(setting.id) === read.value) continue;
        this.excluded.delete(setting.id);
      }
      const stored = this.baseline[setting.id];
      if (read.value === (stored ?? setting.defaultValue)) continue;
      changes[setting.id] = read.value === setting.defaultValue ? null : read.value;
    }
    return changes;
  }

  /**
   * Fold a successfully sent diff into the baseline. The baseline is never
   * replaced by the whole file: entries this build rejected or does not
   * register stay as they were and are not turned into deletions.
   */
  public acceptSaved(sent: ValueChanges): void {
    const next: Record<string, SettingPrimitive> = { ...this.baseline };
    for (const [id, value] of Object.entries(sent)) {
      if (value === null) delete next[id];
      else next[id] = value;
    }
    this.baseline = next;
  }

  /**
   * Hold back the values that were sent and refused by main until the setting
   * changes. The sent value is used, never the current one: the user may have
   * moved to another valid value while the update was in flight, and that value
   * must still be written. Returns the ids that were excluded.
   */
  public exclude(sent: ValueChanges): string[] {
    const excluded: string[] = [];
    for (const [id, sentValue] of Object.entries(sent)) {
      const metadata = this.registry.list().find((setting) => setting.id === id && setting.scope === this.scope);
      if (metadata === undefined) continue;
      this.excluded.set(id, sentValue === null ? metadata.defaultValue : sentValue);
      excluded.push(id);
    }
    return excluded;
  }

  /** The file was rebuilt by main (quarantine): its saved contents are the new baseline. */
  public resetBaseline(values: ValueRecord): void {
    this.baseline = { ...values };
  }

  /** An id that left the registry is applied again (from the baseline) when it comes back. */
  private forgetUnregistered(): void {
    const registered = new Set(this.registeredIds());
    for (const id of [...this.appliedIds]) {
      if (!registered.has(id)) this.appliedIds.delete(id);
    }
  }

  private applyTo(ids: readonly string[], source: ValueRecord): void {
    this.applyingDepth += 1;
    try {
      for (const id of ids) {
        const metadata = this.registry.list().find((setting) => setting.id === id);
        if (metadata === undefined) continue;
        this.appliedIds.add(id);
        const target = source[id] ?? metadata.defaultValue;
        const read = this.registry.getValue(id);
        if (read.kind === "value" && read.value === target) continue;
        const result = this.registry.setValue(id, target);
        if (result.kind !== "updated") {
          // An invalid or unwritable file value never blocks startup; the
          // setting runs on its default and the stored entry is left alone.
          this.rejected.push(id);
          this.baseline = Object.fromEntries(Object.entries(this.baseline).filter(([key]) => key !== id));
          if (read.kind !== "value" || read.value !== metadata.defaultValue) this.registry.setValue(id, metadata.defaultValue);
        }
      }
    } finally {
      this.applyingDepth -= 1;
    }
  }
}
