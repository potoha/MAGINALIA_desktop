/**
 * Pure, environment-neutral schema for the settings panel's durable files.
 * No DOM, Electron, or Node imports: both the main process and the renderer
 * may import this module. Paths below are always relative; the main process
 * resolves them against userData or the current project root.
 */

export type SettingPrimitive = boolean | number | string;

export const USER_SETTINGS_VERSION = 1 as const;
export const PROJECT_SETTINGS_VERSION = 1 as const;

/** Relative to the application userData directory. */
export const USER_SETTINGS_RELATIVE_PATH = "settings/user-settings.json";
/** Relative to the project root. */
export const PROJECT_SETTINGS_RELATIVE_PATH = ".maginalia/settings.json";
export const PROJECT_SETTINGS_TEMPLATE_RELATIVE_PATH = ".maginalia/settings.template.json";

export interface UserSettingsFile {
  readonly version: typeof USER_SETTINGS_VERSION;
  /** Includes values for setting ids this build does not register (preserved). */
  readonly values: Readonly<Record<string, SettingPrimitive>>;
  readonly keybindings: { readonly overrides: Readonly<Record<string, string>> };
}

export interface ProjectSettingsFile {
  readonly version: typeof PROJECT_SETTINGS_VERSION;
  readonly values: Readonly<Record<string, SettingPrimitive>>;
}

export type SettingsParseResult<File> =
  | { readonly kind: "ok"; readonly file: File; readonly droppedEntries: number }
  /** Not JSON, wrong shape, or missing/invalid version. Callers quarantine and start from defaults. */
  | { readonly kind: "corrupt"; readonly reason: string }
  /** Written by a newer build. Callers must not overwrite or quarantine it silently. */
  | { readonly kind: "unsupported-version"; readonly version: number };

/** Structural subset of the renderer's SettingDefinition, so shared code needs no renderer import. */
export type SettingDefinitionLike = {
  readonly id: string;
  readonly scope: "user" | "project";
  readonly validate?: (value: never) => string | null | undefined;
} & (
  | { readonly type: "boolean"; readonly defaultValue: boolean }
  | { readonly type: "number"; readonly defaultValue: number }
  | { readonly type: "string"; readonly defaultValue: string }
  | { readonly type: "enum"; readonly defaultValue: string; readonly options: readonly string[] }
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrimitive(value: unknown): value is SettingPrimitive {
  return typeof value === "boolean"
    || typeof value === "string"
    || (typeof value === "number" && Number.isFinite(value));
}

function parseJsonObject(text: string): Record<string, unknown> | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return "The file is not valid JSON.";
  }
  return isRecord(parsed) ? parsed : "The file does not contain a JSON object.";
}

/** Keeps primitive entries (known or unknown ids alike); drops anything else. */
function readValues(raw: unknown): { values: Record<string, SettingPrimitive>; dropped: number } | undefined {
  if (!isRecord(raw)) return undefined;
  const values: Record<string, SettingPrimitive> = {};
  let dropped = 0;
  for (const [id, value] of Object.entries(raw)) {
    if (id === "__proto__" || !isPrimitive(value)) dropped += 1;
    else values[id] = value;
  }
  return { values, dropped };
}

function readOverrides(raw: unknown): { overrides: Record<string, string>; dropped: number } {
  const overrides: Record<string, string> = {};
  let dropped = 0;
  if (!isRecord(raw)) return { overrides, dropped: raw === undefined ? 0 : 1 };
  for (const [commandId, binding] of Object.entries(raw)) {
    if (commandId === "__proto__" || typeof binding !== "string" || binding.length === 0) dropped += 1;
    else overrides[commandId] = binding;
  }
  return { overrides, dropped };
}

function checkVersion(
  object: Record<string, unknown>,
  supported: number
): { kind: "corrupt"; reason: string } | { kind: "unsupported-version"; version: number } | undefined {
  const { version } = object;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { kind: "corrupt", reason: "The settings version is missing or invalid." };
  }
  if (version > supported) return { kind: "unsupported-version", version };
  return undefined;
}

export function createEmptyUserSettings(): UserSettingsFile {
  return { version: USER_SETTINGS_VERSION, values: {}, keybindings: { overrides: {} } };
}

export function createEmptyProjectSettings(): ProjectSettingsFile {
  return { version: PROJECT_SETTINGS_VERSION, values: {} };
}

export function parseUserSettings(text: string): SettingsParseResult<UserSettingsFile> {
  const object = parseJsonObject(text);
  if (typeof object === "string") return { kind: "corrupt", reason: object };
  const versionProblem = checkVersion(object, USER_SETTINGS_VERSION);
  if (versionProblem !== undefined) return versionProblem;
  const values = readValues(object.values);
  if (values === undefined) return { kind: "corrupt", reason: "The values entry is missing or not an object." };
  const keybindings = readOverrides(isRecord(object.keybindings) ? object.keybindings.overrides : object.keybindings);
  return {
    kind: "ok",
    droppedEntries: values.dropped + keybindings.dropped,
    file: { version: USER_SETTINGS_VERSION, values: values.values, keybindings: { overrides: keybindings.overrides } }
  };
}

export function parseProjectSettings(text: string): SettingsParseResult<ProjectSettingsFile> {
  const object = parseJsonObject(text);
  if (typeof object === "string") return { kind: "corrupt", reason: object };
  const versionProblem = checkVersion(object, PROJECT_SETTINGS_VERSION);
  if (versionProblem !== undefined) return versionProblem;
  const values = readValues(object.values);
  if (values === undefined) return { kind: "corrupt", reason: "The values entry is missing or not an object." };
  return { kind: "ok", droppedEntries: values.dropped, file: { version: PROJECT_SETTINGS_VERSION, values: values.values } };
}

/** Strong signals only, to avoid rejecting ordinary text such as a header containing "/". */
const MACHINE_PATH_PATTERN = /^(?:[A-Za-z]:[\\/]|\\\\|file:\/\/|\/(?:Users|home)\/)/u;

export function looksLikeMachineAbsolutePath(value: string): boolean {
  return MACHINE_PATH_PATTERN.test(value.trimStart());
}

export type SettingsSerializeResult =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "rejected"; readonly ids: readonly string[] };

function sortedEntries<T>(record: Readonly<Record<string, T>>): [string, T][] {
  return Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function stableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Restricts the machine-path check to the ids being changed, so a violating
 * value already present in the file never blocks an unrelated update.
 * Omitted (or a missing set) means every entry is checked.
 */
export interface SerializeCheckScope {
  readonly valueIds?: ReadonlySet<string>;
  readonly overrideIds?: ReadonlySet<string>;
}

function offendingPathIds(
  values: Readonly<Record<string, SettingPrimitive>>,
  overrides: Readonly<Record<string, string>> = {},
  scope: SerializeCheckScope = {}
): string[] {
  const ids = sortedEntries(values)
    .filter(([id]) => scope.valueIds === undefined || scope.valueIds.has(id))
    .filter(([, value]) => typeof value === "string" && looksLikeMachineAbsolutePath(value))
    .map(([id]) => id);
  return ids.concat(
    sortedEntries(overrides)
      .filter(([id]) => scope.overrideIds === undefined || scope.overrideIds.has(id))
      .filter(([, binding]) => looksLikeMachineAbsolutePath(binding))
      .map(([id]) => id)
  );
}

/** Deterministic output: sorted keys, 2-space indent, trailing newline. Refuses absolute machine paths. */
export function serializeUserSettings(file: UserSettingsFile, scope?: SerializeCheckScope): SettingsSerializeResult {
  const ids = offendingPathIds(file.values, file.keybindings.overrides, scope);
  if (ids.length > 0) return { kind: "rejected", ids };
  return {
    kind: "ok",
    text: stableJson({
      version: USER_SETTINGS_VERSION,
      values: Object.fromEntries(sortedEntries(file.values)),
      keybindings: { overrides: Object.fromEntries(sortedEntries(file.keybindings.overrides)) }
    })
  };
}

export function serializeProjectSettings(file: ProjectSettingsFile, scope?: SerializeCheckScope): SettingsSerializeResult {
  const ids = offendingPathIds(file.values, {}, scope);
  if (ids.length > 0) return { kind: "rejected", ids };
  return {
    kind: "ok",
    text: stableJson({ version: PROJECT_SETTINGS_VERSION, values: Object.fromEntries(sortedEntries(file.values)) })
  };
}

function mergeValues(
  current: Readonly<Record<string, SettingPrimitive>>,
  changes: Readonly<Record<string, SettingPrimitive | undefined>>
): Record<string, SettingPrimitive> {
  const next: Record<string, SettingPrimitive> = { ...current };
  for (const [id, value] of Object.entries(changes)) {
    if (id === "__proto__") continue;
    if (value === undefined) delete next[id];
    else next[id] = value;
  }
  return next;
}

/** Sets or (with undefined) removes values while preserving every other id, known or not. */
export function withUserValues(
  file: UserSettingsFile,
  changes: Readonly<Record<string, SettingPrimitive | undefined>>
): UserSettingsFile {
  return { ...file, values: mergeValues(file.values, changes) };
}

export function withProjectValues(
  file: ProjectSettingsFile,
  changes: Readonly<Record<string, SettingPrimitive | undefined>>
): ProjectSettingsFile {
  return { ...file, values: mergeValues(file.values, changes) };
}

export interface RejectedSettingValue {
  readonly id: string;
  readonly reason: string;
}

export interface ResolvedSettingValues {
  /** Valid stored values for registered ids of the requested scope. */
  readonly applied: Readonly<Record<string, SettingPrimitive>>;
  /** Registered ids whose stored value failed type/option/validator checks; the default stays in effect. */
  readonly rejected: readonly RejectedSettingValue[];
  /** Ids not registered in this build (or registered in another scope). Never applied, never deleted. */
  readonly unknownIds: readonly string[];
}

function checkValue(definition: SettingDefinitionLike, value: SettingPrimitive): string | null {
  switch (definition.type) {
    case "boolean":
      if (typeof value !== "boolean") return "Expected true or false.";
      break;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return "Expected a finite number.";
      break;
    case "string":
      if (typeof value !== "string") return "Expected text.";
      break;
    case "enum":
      if (typeof value !== "string" || !definition.options.includes(value)) return "Not one of the available options.";
      break;
  }
  if (definition.validate !== undefined) {
    try {
      const message = definition.validate(value as never);
      if (typeof message === "string" && message.trim().length > 0) return message.trim();
    } catch {
      return "The value could not be validated.";
    }
  }
  return null;
}

/** Splits stored values into applicable, rejected (invalid for a registered id), and unknown. */
export function resolveStoredValues(
  stored: Readonly<Record<string, SettingPrimitive>>,
  definitions: readonly SettingDefinitionLike[],
  scope: "user" | "project"
): ResolvedSettingValues {
  const byId = new Map(definitions.filter((d) => d.scope === scope).map((d) => [d.id, d] as const));
  const applied: Record<string, SettingPrimitive> = {};
  const rejected: RejectedSettingValue[] = [];
  const unknownIds: string[] = [];
  for (const [id, value] of sortedEntries(stored)) {
    const definition = byId.get(id);
    if (definition === undefined) {
      unknownIds.push(id);
      continue;
    }
    const reason = checkValue(definition, value);
    if (reason === null) applied[id] = value;
    else rejected.push({ id, reason });
  }
  return { applied, rejected, unknownIds };
}
