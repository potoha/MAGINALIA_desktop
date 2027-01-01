import { describe, expect, it } from "vitest";
import { SettingsRegistry } from "../../../../renderer/settings-registry";
import { DIRECTION, FONT_SIZE, HEADER, OPTIMIZE, addSetting } from "./test-support";
import {
  EMPTY_SEARCH_TEXT,
  THEME_PLACEHOLDER_ID,
  THEME_PLACEHOLDER_LABEL,
  buildPanelView,
  matchesQuery,
  parseNumberInput,
  type PanelViewInput
} from "./view-model";

function fixture(initial: { direction?: string; optimize?: boolean; fontSize?: number } = {}) {
  const registry = new SettingsRegistry();
  addSetting(registry, DIRECTION, initial.direction);
  addSetting(registry, OPTIMIZE, initial.optimize);
  addSetting(registry, FONT_SIZE, initial.fontSize);
  addSetting(registry, HEADER);
  return registry;
}

function input(registry: SettingsRegistry, overrides: Partial<PanelViewInput> = {}): PanelViewInput {
  return { settings: registry, query: "", selectedCategory: null, errors: new Map(), drafts: new Map(), ...overrides };
}

// SET-02, SET-03, SET-13.
describe("buildPanelView: categories and sections (SET-02)", () => {
  it("lists every category as one nav item and one section, with the first category selected", () => {
    const view = buildPanelView(input(fixture()));
    expect(view.nav.map((item) => item.label).sort()).toEqual(["書き出し", "表示", THEME_PLACEHOLDER_LABEL].sort());
    expect(view.sections.map((section) => section.category).sort()).toEqual(["書き出し", "表示"]);
    expect(view.nav.filter((item) => item.selected)).toHaveLength(1);
    expect(view.selectedCategory).toBe(view.nav[0]!.id);
    for (const item of view.nav.filter((entry) => entry.disabledReason === null)) {
      expect(view.sections.some((section) => section.anchorId === item.anchorId)).toBe(true);
    }
  });

  it("keeps a valid selection and falls back when the selected category has no match", () => {
    const registry = fixture();
    expect(buildPanelView(input(registry, { selectedCategory: "表示" })).selectedCategory).toBe("表示");
    const filtered = buildPanelView(input(registry, { selectedCategory: "表示", query: "ヘッダー" }));
    expect(filtered.selectedCategory).toBe("書き出し");
    expect(filtered.nav.find((item) => item.id === "表示")).toMatchObject({ disabled: true, disabledReason: "no-match", anchorId: null });
  });

  it("filters rows by title, description or id only, and reports the empty state", () => {
    const registry = fixture();
    const rowIds = (query: string) => buildPanelView(input(registry, { query })).sections.flatMap((s) => s.rows.map((r) => r.id));
    expect(rowIds("文字方向")).toEqual(["test.direction"]);
    expect(rowIds("左ヘッダー")).toEqual(["test.header-left"]);
    expect(rowIds("TEST.FONT")).toEqual(["test.font-size"]);
    // The registry's own search matches category/owner/type too; the panel must not.
    expect(rowIds("enum")).toEqual([]);
    expect(rowIds("test.owner")).toEqual([]);
    const none = buildPanelView(input(registry, { query: "存在しない設定" }));
    expect(none.emptyText).toBe(EMPTY_SEARCH_TEXT);
    expect(none.sections).toEqual([]);
    expect(buildPanelView(input(registry)).emptyText).toBeNull();
  });

  it("matchesQuery ignores surrounding whitespace and case", () => {
    expect(matchesQuery({ ...DIRECTION } as never, "  HORIZONTAL ")).toBe(false);
    expect(matchesQuery({ ...DIRECTION } as never, "  TEST.dir ")).toBe(true);
  });
});

describe("buildPanelView: theme placeholder (SET-13)", () => {
  it("is the last nav item, disabled, unselected, without an anchor", () => {
    for (const query of ["", "文字", "存在しない設定"]) {
      const view = buildPanelView(input(fixture(), { query }));
      const last = view.nav[view.nav.length - 1]!;
      expect(last).toMatchObject({
        id: THEME_PLACEHOLDER_ID, label: "テーマ（0.2.2予定）", disabled: true, disabledReason: "placeholder", selected: false, anchorId: null
      });
    }
  });

  it("cannot become the selected category", () => {
    const view = buildPanelView(input(fixture(), { selectedCategory: THEME_PLACEHOLDER_ID }));
    expect(view.selectedCategory).not.toBe(THEME_PLACEHOLDER_ID);
  });
});

describe("buildPanelView: rows (SET-03)", () => {
  const rowOf = (registry: SettingsRegistry, id: string, overrides: Partial<PanelViewInput> = {}) =>
    buildPanelView(input(registry, overrides)).sections.flatMap((s) => s.rows).find((r) => r.id === id)!;

  it("maps each setting type to its control, with scope and default labels", () => {
    const registry = fixture();
    expect(rowOf(registry, "test.optimize")).toMatchObject({ control: { kind: "switch", checked: true }, scopeLabel: "ユーザー", defaultLabel: "オン" });
    expect(rowOf(registry, "test.direction").control).toMatchObject({ kind: "select", value: "horizontal" });
    expect(rowOf(registry, "test.font-size").control).toMatchObject({ kind: "number", value: "16" });
    expect(rowOf(registry, "test.header-left")).toMatchObject({ control: { kind: "text", value: "" }, scopeLabel: "プロジェクト" });
  });

  it("flags 変更済み only while the value differs from the default", () => {
    expect(rowOf(fixture(), "test.optimize").changed).toBe(false);
    expect(rowOf(fixture({ optimize: false }), "test.optimize").changed).toBe(true);
    // Stored but equal to the default is not "changed".
    expect(rowOf(fixture({ optimize: true }), "test.optimize").changed).toBe(false);
  });

  it("passes number constraints through and prefers the draft text", () => {
    const registry = fixture({ fontSize: 20 });
    const row = rowOf(registry, "test.font-size", {
      numberConstraints: () => ({ min: 8, max: 40, step: 1 }),
      drafts: new Map([["test.font-size", "99"]])
    });
    expect(row.control).toEqual({ kind: "number", value: "99", min: 8, max: 40, step: 1 });
  });

  it("uses Japanese labels for known enum values and shows an injected error", () => {
    const registry = new SettingsRegistry();
    addSetting(registry, { ...DIRECTION, id: "maginalia.renderer.default-writing-direction" });
    const row = rowOf(registry, "maginalia.renderer.default-writing-direction", {
      errors: new Map([["maginalia.renderer.default-writing-direction", "保存できません。"]])
    });
    expect(row.control).toMatchObject({ options: [{ value: "horizontal", label: "横書き" }, { value: "vertical", label: "縦書き" }] });
    expect(row.error).toBe("保存できません。");
  });

  it("surfaces an invalid stored value as an error and shows the default in the control", () => {
    const registry = fixture({ fontSize: 999 });
    const row = rowOf(registry, "test.font-size");
    expect(row.error).toBe("8 から 40 の間で指定してください。");
    expect(row.control).toMatchObject({ kind: "number", value: "16" });
    expect(row.changed).toBe(false);
  });
});

describe("parseNumberInput", () => {
  it("accepts finite numbers and rejects empty or non-numeric text", () => {
    expect(parseNumberInput(" 12.5 ")).toEqual({ ok: true, value: 12.5 });
    expect(parseNumberInput("")).toMatchObject({ ok: false });
    expect(parseNumberInput("abc")).toMatchObject({ ok: false });
    expect(parseNumberInput("Infinity")).toMatchObject({ ok: false });
  });
});
