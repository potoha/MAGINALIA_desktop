/** The export settings as panel fields (exo protocol 1.7): the rows of the settings panel, for an exo to draw. */
import type { ExoPanelField } from "@maginalia/exo-protocol";
import { buildPanelView, describeOutcome, parseNumberInput } from "../features/settings-panel/renderer/panel/view-model";
import { EXPORT_SETTING_IDS as ID, EXPORT_SETTINGS_CATEGORY, NOTE_FORMAT_CATEGORY } from "./export-settings-registration";
import type { SettingsRegistry } from "./settings-registry";

export const SET_EXPORT_FIELD_COMMAND_ID = "maginalia.export.setValue";

const CATEGORY = { export: EXPORT_SETTINGS_CATEGORY, noteFormat: NOTE_FORMAT_CATEGORY } as const;

/** The settings panel sorts by title; a tab goes from the page as a whole to its details, a switch before what it switches. */
const ORDER: readonly string[] = [
  ID.writingMode, ID.columns, ID.paperSize, ID.orientation, ID.marginTop, ID.marginBottom, ID.marginLeft, ID.marginRight,
  ID.bodyFont, ID.headingFont, ID.fontSize, ID.lineHeight, ID.paragraphIndent, ID.headerLeft, ID.headerCenter, ID.headerRight,
  ID.pageNumber, ID.citationNotation, ID.headingNumbers, ID.headingNumberSeparator,
  ID.notePlacement, ID.noteSectionLevel, ID.noteFormat, ID.headNoteShare, ID.headNoteFontSize, ID.footNoteShare, ID.footNoteFontSize, ID.noteRule
];
const place = (id: string): number => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);

export function exportPanelFields(registry: Pick<SettingsRegistry, "list" | "getValue">, tab: keyof typeof CATEGORY): readonly ExoPanelField[] {
  const view = buildPanelView({
    settings: { list: () => registry.list().filter((setting) => setting.category === CATEGORY[tab]), getValue: (id) => registry.getValue(id) },
    query: "", selectedCategory: null, errors: new Map(), drafts: new Map(), themePlaceholder: false
  });
  const rows = view.sections.flatMap((section) => section.rows).sort((a, b) => place(a.id) - place(b.id));
  return rows.map(({ id, title, description, control }): ExoPanelField => {
    const { kind, ...rest } = control.kind === "switch" ? { kind: control.kind, value: String(control.checked) } : control;
    return { id, label: title, description, kind, ...rest, action: { label: title, command: SET_EXPORT_FIELD_COMMAND_ID, args: { setting: id } } };
  });
}

/** Throws the message to show when the value is refused; the value in effect stays. */
export function setExportPanelField(registry: Pick<SettingsRegistry, "list" | "setValue">, args: Readonly<Record<string, string>> | undefined): void {
  const setting = registry.list().find((entry) => entry.id === args?.setting && Object.values<string>(CATEGORY).includes(entry.category));
  const raw = args?.value;
  if (setting === undefined || raw === undefined) return;
  let value: string | number | boolean = raw;
  if (setting.type === "boolean") value = raw === "true";
  if (setting.type === "number") {
    const parsed = parseNumberInput(raw);
    if (!parsed.ok) throw new Error(`${setting.title}：${parsed.error}`);
    value = parsed.value;
  }
  const failure = describeOutcome(registry.setValue(setting.id, value));
  if (failure !== null) throw new Error(`${setting.title}：${failure}`);
}
