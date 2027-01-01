import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsRegistry } from "../../../../renderer/settings-registry";
import { FakeDocument, FakeElement } from "./fake-dom";
import { createSettingsPanelView, type SettingsPanelView, type SettingsPanelViewOptions } from "./panel-view";
import { DIRECTION, FONT_SIZE, HEADER, OPTIMIZE, addSetting } from "./test-support";

// DOM here is a hand-made fake (node environment, no jsdom). Real layout, scrolling and focus rings are NOT VERIFIED.

interface Rig {
  readonly doc: FakeDocument;
  readonly registry: SettingsRegistry;
  readonly stores: Record<string, { get(): unknown }>;
  readonly panel: SettingsPanelView;
  readonly root: FakeElement;
}

let panels: SettingsPanelView[] = [];
afterEach(() => {
  for (const panel of panels) panel.dispose();
  panels = [];
});

function setup(extra: Partial<SettingsPanelViewOptions> = {}, initial: { optimize?: boolean; direction?: string } = {}): Rig {
  const doc = new FakeDocument();
  const registry = new SettingsRegistry();
  const stores = {
    direction: addSetting(registry, DIRECTION, initial.direction),
    optimize: addSetting(registry, OPTIMIZE, initial.optimize),
    fontSize: addSetting(registry, FONT_SIZE),
    header: addSetting(registry, HEADER)
  };
  const panel = createSettingsPanelView({
    document: doc as unknown as Document,
    registry,
    numberConstraints: (setting) => (setting.id === FONT_SIZE.id ? { min: 8, max: 40, step: 1 } : undefined),
    ...extra
  });
  panels.push(panel);
  return { doc, registry, stores, panel, root: panel.element as unknown as FakeElement };
}

const control = (rig: Rig, id: string) => rig.root.find((e) => e.dataset.settingControl === "true" && e.dataset.settingId === id)!;
const row = (rig: Rig, id: string) => rig.root.find((e) => e.tagName === "article" && e.dataset.settingId === id)!;
const navItem = (rig: Rig, id: string) => rig.root.find((e) => e.className === "settings-panel-nav-item" && e.dataset.category === id)!;
const rowIds = (rig: Rig) => rig.root.findAll((e) => e.tagName === "article").map((e) => e.dataset.settingId);
const search = (rig: Rig) => rig.root.find((e) => e.className === "settings-panel-search-input")!;
const status = (rig: Rig) => rig.root.find((e) => e.className === "settings-panel-status")!;

// SET-02, SET-03, SET-04, SET-11, SET-13.
describe("panel DOM: structure and rows (SET-03)", () => {
  it("renders a labelled panel with a nav, a search input and every setting row", () => {
    const rig = setup();
    expect(rig.root.getAttribute("aria-labelledby")).toBe("settings-panel-title");
    expect(rig.root.find((e) => e.tagName === "nav")?.getAttribute("aria-label")).toBe("設定カテゴリ");
    expect(search(rig).type).toBe("search");
    expect(rig.root.find((e) => e.tagName === "label" && e.htmlFor === "settings-panel-search")).toBeDefined();
    expect(rowIds(rig).sort()).toEqual(["test.direction", "test.font-size", "test.header-left", "test.optimize"]);
  });

  it("uses a switch for boolean, a select for enum, number and text inputs otherwise", () => {
    const rig = setup();
    const toggle = control(rig, "test.optimize");
    expect(toggle.tagName).toBe("button");
    expect(toggle.getAttribute("role")).toBe("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(control(rig, "test.direction").tagName).toBe("select");
    const number = control(rig, "test.font-size");
    expect([number.tagName, number.type, number.min, number.max, number.step]).toEqual(["input", "number", "8", "40", "1"]);
    expect([control(rig, "test.header-left").tagName, control(rig, "test.header-left").type]).toEqual(["input", "text"]);
  });

  it("names each control by its row title and describes it by the description", () => {
    const rig = setup();
    const toggle = control(rig, "test.optimize");
    const titleId = toggle.getAttribute("aria-labelledby")!;
    expect(rig.root.find((e) => e.id === titleId)?.textContent).toBe("最適化");
    expect(toggle.getAttribute("aria-describedby")).toBe("settings-row-description-test-optimize");
    expect(row(rig, "test.optimize").textContent).toContain("範囲: ユーザー");
    expect(row(rig, "test.header-left").textContent).toContain("範囲: プロジェクト");
    expect(row(rig, "test.optimize").textContent).toContain("既定値: オン");
  });

  it("toggling the switch writes through the registry and shows 変更済み", () => {
    const rig = setup();
    expect(row(rig, "test.optimize").textContent).not.toContain("変更済み");
    control(rig, "test.optimize").click();
    expect(rig.stores.optimize.get()).toBe(false);
    expect(control(rig, "test.optimize").getAttribute("aria-checked")).toBe("false");
    expect(row(rig, "test.optimize").textContent).toContain("変更済み");
    control(rig, "test.optimize").click();
    expect(rig.stores.optimize.get()).toBe(true);
    expect(row(rig, "test.optimize").textContent).not.toContain("変更済み");
  });

  it("writes enum, number and string edits", () => {
    const rig = setup();
    control(rig, "test.direction").edit("vertical");
    expect(rig.stores.direction.get()).toBe("vertical");
    expect(row(rig, "test.direction").textContent).toContain("変更済み");
    control(rig, "test.font-size").edit("24");
    expect(rig.stores.fontSize.get()).toBe(24);
    control(rig, "test.header-left").edit("章タイトル");
    expect(rig.stores.header.get()).toBe("章タイトル");
  });

  it("re-renders when the registry changes elsewhere (e.g. a reset or the sync layer)", () => {
    const rig = setup();
    rig.registry.setValue("test.optimize", false);
    expect(row(rig, "test.optimize").textContent).toContain("変更済み");
    rig.registry.reset("test.optimize");
    expect(row(rig, "test.optimize").textContent).not.toContain("変更済み");
  });
});

describe("panel DOM: validation errors (SET-03)", () => {
  it("rejects an out-of-range number, keeps the typed text and links the error to the input", () => {
    const rig = setup();
    control(rig, "test.font-size").edit("99");
    expect(rig.stores.fontSize.get()).toBeUndefined();
    const input = control(rig, "test.font-size");
    expect(input.value).toBe("99");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const errorId = input.getAttribute("aria-describedby")!.split(" ").find((id) => id.startsWith("settings-row-error-"))!;
    const message = rig.root.find((e) => e.id === errorId)!;
    expect(message.textContent).toBe("8 から 40 の間で指定してください。");
    expect(message.getAttribute("role")).toBe("alert");
    expect(row(rig, "test.font-size").textContent).not.toContain("変更済み");
  });

  it("rejects empty and non-numeric number input without calling the registry", () => {
    const rig = setup();
    const spy = vi.spyOn(rig.registry, "setValue");
    control(rig, "test.font-size").edit("");
    expect(row(rig, "test.font-size").textContent).toContain("数値を入力してください。");
    control(rig, "test.font-size").edit("abc");
    expect(spy).not.toHaveBeenCalled();
    expect(rig.stores.fontSize.get()).toBeUndefined();
  });

  it("clears the error and the draft after a valid edit", () => {
    const rig = setup();
    control(rig, "test.font-size").edit("99");
    control(rig, "test.font-size").edit("20");
    expect(rig.stores.fontSize.get()).toBe(20);
    expect(control(rig, "test.font-size").getAttribute("aria-invalid")).toBeNull();
    expect(rig.root.find((e) => e.getAttribute("role") === "alert")).toBeUndefined();
    expect(control(rig, "test.font-size").getAttribute("aria-describedby")).toBe("settings-row-description-test-font-size");
  });

  it("shows a failed write and keeps the in-memory registry usable", () => {
    const doc = new FakeDocument();
    const registry = new SettingsRegistry();
    registry.register(OPTIMIZE as never, { getValue: () => undefined, setValue: () => { throw new Error("disk full"); } } as never);
    const panel = createSettingsPanelView({ document: doc as unknown as Document, registry });
    panels.push(panel);
    const root = panel.element as unknown as FakeElement;
    root.find((e) => e.getAttribute("role") === "switch")!.click();
    expect(root.find((e) => e.getAttribute("role") === "alert")?.textContent).toBe("disk full");
  });
});

describe("panel DOM: search (SET-02)", () => {
  it("shows only matching rows and announces the empty state", () => {
    const rig = setup();
    const input = search(rig);
    input.value = "文字方向";
    input.dispatch("input");
    expect(rowIds(rig)).toEqual(["test.direction"]);
    expect(status(rig).textContent).toBe("");
    input.value = "存在しない設定";
    input.dispatch("input");
    expect(rowIds(rig)).toEqual([]);
    expect(status(rig).textContent).toBe("一致する設定はありません。");
    expect(rig.root.find((e) => e.className === "settings-panel-empty")?.textContent).toBe("一致する設定はありません。");
    input.value = "";
    input.dispatch("input");
    expect(rowIds(rig)).toHaveLength(4);
  });

  it("setQuery and focusSearch drive the same input", () => {
    const rig = setup();
    rig.panel.setQuery("test.header");
    expect(search(rig).value).toBe("test.header");
    expect(rowIds(rig)).toEqual(["test.header-left"]);
    rig.panel.focusSearch();
    expect(rig.doc.activeElement).toBe(search(rig));
  });

  it("keeps the search input element (and focus) while typing re-renders the list", () => {
    const rig = setup();
    const input = search(rig);
    input.focus();
    input.value = "表示";
    input.dispatch("input");
    expect(search(rig)).toBe(input);
    expect(rig.doc.activeElement).toBe(input);
  });
});

describe("panel DOM: category navigation (SET-02)", () => {
  it("clicking a category selects it and scrolls its section into view", () => {
    const rig = setup();
    const first = rig.panel.getSelectedCategory()!;
    const other = first === "表示" ? "書き出し" : "表示";
    navItem(rig, other).click();
    expect(rig.panel.getSelectedCategory()).toBe(other);
    expect(navItem(rig, other).getAttribute("aria-current")).toBe("true");
    expect(navItem(rig, first).getAttribute("aria-current")).toBeNull();
    const section = rig.root.find((e) => e.tagName === "section" && e.dataset.category === other)!;
    expect(section.scrolledIntoView).toBe(1);
    expect(section.id).toMatch(/^settings-panel-section-\d+$/u);
  });

  it("lists all categories as sections stacked in one list (not a filter)", () => {
    const rig = setup();
    const sections = rig.root.findAll((e) => e.tagName === "section" && e.dataset.category !== undefined);
    expect(sections.map((s) => s.dataset.category).sort()).toEqual(["書き出し", "表示"]);
    navItem(rig, "書き出し").click();
    expect(rowIds(rig)).toHaveLength(4);
  });

  it("disables nav items whose category has no match and ignores clicks on them", () => {
    const rig = setup();
    rig.panel.setQuery("ヘッダー");
    const hidden = navItem(rig, "表示");
    expect(hidden.disabled).toBe(true);
    expect(hidden.getAttribute("aria-disabled")).toBe("true");
    hidden.click();
    expect(rig.panel.getSelectedCategory()).toBe("書き出し");
  });
});

describe("panel DOM: theme placeholder (SET-13)", () => {
  it("renders 「テーマ（0.2.2予定）」 as a disabled button that cannot be selected or focused", () => {
    const rig = setup();
    const theme = navItem(rig, "theme-placeholder");
    expect(theme.textContent).toBe("テーマ（0.2.2予定）");
    expect(theme.tagName).toBe("button");
    expect(theme.disabled).toBe(true);
    expect(theme.getAttribute("aria-disabled")).toBe("true");
    const before = rig.panel.getSelectedCategory();
    theme.click();
    theme.focus();
    expect(rig.panel.getSelectedCategory()).toBe(before);
    expect(rig.doc.activeElement).not.toBe(theme);
    rig.panel.selectCategory("theme-placeholder");
    expect(rig.panel.getSelectedCategory()).toBe(before);
  });
});

describe("panel DOM: reset entry points (U6 hooks)", () => {
  it("renders no reset buttons when no callbacks are injected", () => {
    const rig = setup();
    expect(rig.root.findAll((e) => e.className === "settings-panel-reset")).toHaveLength(0);
  });

  it("only forwards to the injected callbacks and never changes values itself", () => {
    const onResetSetting = vi.fn();
    const onResetCategory = vi.fn();
    const rig = setup({ onResetSetting, onResetCategory }, { optimize: false });
    const reset = rig.root.find((e) => e.dataset.action === "reset-setting" && e.dataset.settingId === "test.optimize")!;
    expect(reset.disabled).toBe(false);
    expect(reset.getAttribute("aria-label")).toBe("最適化を既定値に戻す");
    reset.click();
    expect(onResetSetting).toHaveBeenCalledWith("test.optimize");
    expect(rig.stores.optimize.get()).toBe(false);
    rig.root.find((e) => e.dataset.action === "reset-category" && e.dataset.category === "表示")!.click();
    expect(onResetCategory).toHaveBeenCalledWith("表示");
    expect(rig.stores.optimize.get()).toBe(false);
  });

  it("disables the row reset button while the row is at its default", () => {
    const rig = setup({ onResetSetting: vi.fn() });
    const reset = rig.root.find((e) => e.dataset.action === "reset-setting" && e.dataset.settingId === "test.optimize")!;
    expect(reset.disabled).toBe(true);
  });
});

describe("panel DOM: focus and lifecycle", () => {
  it("keeps focus on the same control across a re-render", () => {
    const rig = setup();
    control(rig, "test.optimize").focus();
    const before = control(rig, "test.optimize");
    before.click();
    const after = control(rig, "test.optimize");
    expect(after).not.toBe(before);
    expect(rig.doc.activeElement).toBe(after);
  });

  it("stops rendering after dispose", () => {
    const rig = setup();
    rig.panel.dispose();
    const before = control(rig, "test.optimize");
    rig.registry.setValue("test.optimize", false);
    expect(control(rig, "test.optimize")).toBe(before);
  });
});

describe("settings panel: toolbar slot (U9)", () => {
  it("places the caller's toolbar between the title and the body, once, and leaves it to the caller to dispose", () => {
    const doc = new FakeDocument();
    const toolbar = doc.createElement("div");
    toolbar.className = "settings-panel-tools";
    const { root, panel } = setup({ toolbar: toolbar as unknown as HTMLElement });
    expect(root.children.map((child) => child.className)).toEqual(["settings-panel-title", "settings-panel-tools", "settings-panel-body"]);
    expect(root.children[1]).toBe(toolbar);
    panel.dispose();
    expect(toolbar.parent).toBe(root);
  });

  it("without a toolbar the structure is unchanged", () => {
    const { root } = setup();
    expect(root.children.map((child) => child.className)).toEqual(["settings-panel-title", "settings-panel-body"]);
  });
});
