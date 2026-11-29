import {
  PROJECT_SETTINGS_TEMPLATE_RELATIVE_PATH,
  PROJECT_SETTINGS_VERSION,
  serializeProjectSettings,
  type SettingDefinitionLike,
  type SettingPrimitive
} from "./settings-schema";

export type ProjectSettingsTemplate =
  /** No project-scope settings are registered; creation must be disabled (SET-06/07). */
  | { readonly kind: "empty" }
  | {
    readonly kind: "ready";
    /** Relative to the project root; never absolute. */
    readonly relativePath: string;
    readonly text: string;
    readonly ids: readonly string[];
  };

/**
 * Template of every registered project-scope setting with its default. It has
 * the same shape as settings.json so a user can copy it over. Callers write it
 * exclusively (`wx`) and report instead of overwriting an existing file.
 */
export function buildProjectSettingsTemplate(definitions: readonly SettingDefinitionLike[]): ProjectSettingsTemplate {
  const projectDefinitions = definitions
    .filter((definition) => definition.scope === "project")
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (projectDefinitions.length === 0) return { kind: "empty" };
  const values: Record<string, SettingPrimitive> = {};
  for (const definition of projectDefinitions) values[definition.id] = definition.defaultValue;
  const serialized = serializeProjectSettings({ version: PROJECT_SETTINGS_VERSION, values });
  if (serialized.kind !== "ok") {
    throw new Error("A project setting default looks like a machine-local absolute path.");
  }
  return {
    kind: "ready",
    relativePath: PROJECT_SETTINGS_TEMPLATE_RELATIVE_PATH,
    text: serialized.text,
    ids: Object.keys(values)
  };
}
