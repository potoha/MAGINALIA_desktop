import { describe, expect, it } from "vitest";
import { exportPanelFields, setExportPanelField } from "./export-panel-fields";
import { EXPORT_SETTING_IDS, EXPORT_SETTINGS_CATEGORY, NOTE_FORMAT_CATEGORY } from "./export-settings-registration";

const definitions = [
  { id: "a.mode", title: "組み方向", category: EXPORT_SETTINGS_CATEGORY, type: "enum", defaultValue: "horizontal", options: ["horizontal", "vertical"] },
  { id: "a.share", title: "頭注の割合", category: NOTE_FORMAT_CATEGORY, type: "number", defaultValue: 20 },
  { id: "a.rule", title: "線", category: NOTE_FORMAT_CATEGORY, type: "boolean", defaultValue: true },
  { id: "b.theme", title: "テーマ", category: "表示", type: "boolean", defaultValue: false }
];

function registry() {
  const values = new Map<string, unknown>(definitions.map(({ id, defaultValue }) => [id, defaultValue]));
  return {
    values,
    list: () => definitions,
    getValue: (id: string) => ({ kind: "value", value: values.get(id), source: "stored" }),
    setValue: (id: string, value: unknown) => { values.set(id, value); return { kind: "accepted" }; }
  };
}

// NTF-02, NTF-03: the fields of the two tabs, and a refused value.
describe("export settings as panel fields", () => {
  it("gives each tab the settings of its own category", () => {
    const source = registry() as never;
    expect(exportPanelFields(source, "export").map(({ id, kind, value }) => [id, kind, value])).toEqual([["a.mode", "select", "horizontal"]]);
    expect(exportPanelFields(source, "noteFormat").map(({ id, kind, value }) => [id, kind, value])).toEqual([["a.share", "number", "20"], ["a.rule", "switch", "true"]]);
  });

  it("has a place for every export setting, the switch before what it switches", () => {
    const all = Object.values(EXPORT_SETTING_IDS).map((id) => ({ id, title: id, category: NOTE_FORMAT_CATEGORY, type: "string", defaultValue: "" }));
    const ids = exportPanelFields({ list: () => [{ ...all[0]!, id: "unknown", title: "0" }, ...all], getValue: () => ({ kind: "value", value: "", source: "default" }) } as never, "noteFormat").map(({ id }) => id);
    expect(ids).toHaveLength(all.length + 1);
    expect(ids.at(-1)).toBe("unknown");
    expect(ids.indexOf(EXPORT_SETTING_IDS.noteFormat)).toBeLessThan(ids.indexOf(EXPORT_SETTING_IDS.headNoteShare));
  });

  it("takes a value back and forth, as the type of its setting", () => {
    const source = registry();
    const set = (setting: string, value: string) => setExportPanelField(source as never, { setting, value });
    set("a.mode", "vertical");
    expect(source.values.get("a.mode")).toBe("vertical");
    set("a.mode", "horizontal");
    set("a.share", "15");
    set("a.rule", "false");
    expect([...source.values.values()]).toEqual(["horizontal", 15, false, false]);
  });

  it("leaves other settings alone and says why a value is refused", () => {
    const source = registry();
    setExportPanelField(source as never, { setting: "b.theme", value: "true" });
    expect(source.values.get("b.theme")).toBe(false);
    expect(() => setExportPanelField(source as never, { setting: "a.share", value: "多め" })).toThrow(/^頭注の割合：/u);
  });
});
