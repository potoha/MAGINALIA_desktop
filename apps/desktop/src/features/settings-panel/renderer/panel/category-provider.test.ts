import { afterEach, describe, expect, it } from "vitest";
import { CommandRegistry } from "../../../../renderer/command-registry";
import { KeybindingService } from "../../../../renderer/keybinding-service";
import { SettingsRegistry } from "../../../../renderer/settings-registry";
import { createCheatsheetCategory } from "../shortcuts/cheatsheet-category";
import { createShortcutsCategory } from "../shortcuts/shortcuts-category";
import type { PanelCategoryProvider } from "./category-provider";
import { FakeDocument, FakeElement } from "./fake-dom";
import { createSettingsPanelView, type SettingsPanelView } from "./panel-view";
import { DIRECTION, HEADER, OPTIMIZE, addSetting } from "./test-support";
import { THEME_PLACEHOLDER_ID, buildPanelView } from "./view-model";

// Extension point added in U7a. Fake DOM only: real scrolling and layout are NOT VERIFIED.

let panels: SettingsPanelView[] = [];
afterEach(() => {
  for (const panel of panels) panel.dispose();
  panels = [];
});

interface Log {
  readonly mounted: string[];
  readonly disposed: string[];
  readonly bodies: Map<string, FakeElement>;
}

function fakeProvider(id: string, label: string, log: Log, options: { failMount?: boolean } = {}): PanelCategoryProvider {
  return {
    id,
    label,
    mount({ document: doc, container }) {
      if (options.failMount === true) throw new Error("mount failed");
      log.mounted.push(id);
      log.bodies.set(id, container as unknown as FakeElement);
      const marker = doc.createElement("button");
      marker.dataset.marker = id;
      container.append(marker);
      return { dispose: () => { log.disposed.push(id); } };
    }
  };
}

function setup(providers: (log: Log) => readonly PanelCategoryProvider[]) {
  const doc = new FakeDocument();
  const registry = new SettingsRegistry();
  addSetting(registry, DIRECTION);
  addSetting(registry, OPTIMIZE);
  addSetting(registry, HEADER);
  const log: Log = { mounted: [], disposed: [], bodies: new Map() };
  const panel = createSettingsPanelView({
    document: doc as unknown as Document,
    registry,
    categoryProviders: providers(log)
  });
  panels.push(panel);
  const root = panel.element as unknown as FakeElement;
  return { doc, registry, log, panel, root };
}

const navItem = (root: FakeElement, id: string) => root.find((e) => e.className === "settings-panel-nav-item" && e.dataset.category === id)!;
const providerSection = (root: FakeElement, id: string) => root.find((e) => e.tagName === "section" && e.dataset.category === id && e.className.includes("settings-panel-provider"))!;

describe("view model: provider categories", () => {
  const reader = (registry: SettingsRegistry) => registry;
  function input(registry: SettingsRegistry, extra: Partial<Parameters<typeof buildPanelView>[0]> = {}) {
    return { settings: reader(registry), query: "", selectedCategory: null, errors: new Map(), drafts: new Map(), ...extra };
  }
  function registryWithSettings() {
    const registry = new SettingsRegistry();
    addSetting(registry, DIRECTION);
    addSetting(registry, HEADER);
    return registry;
  }

  it("puts provider items after the registered categories and before the theme placeholder", () => {
    const view = buildPanelView(input(registryWithSettings(), { providers: [{ id: "shortcuts", label: "ショートカット" }, { id: "cheatsheet", label: "ショートカット一覧" }] }));
    expect(view.nav.map((item) => item.id)).toEqual(["書き出し", "表示", "shortcuts", "cheatsheet", THEME_PLACEHOLDER_ID]);
    expect(view.nav[2]).toMatchObject({ label: "ショートカット", disabled: false, disabledReason: null, selected: false, count: 0 });
    expect(view.nav[2]!.anchorId).not.toBe(view.nav[3]!.anchorId);
    expect(view.sections.map((section) => section.category)).toEqual(["書き出し", "表示"]);
  });

  it("selects a provider id and keeps it selected while a query hides the registered categories", () => {
    const providers = [{ id: "shortcuts", label: "ショートカット" }];
    const selected = buildPanelView(input(registryWithSettings(), { providers, selectedCategory: "shortcuts" }));
    expect(selected.selectedCategory).toBe("shortcuts");
    expect(selected.nav.filter((item) => item.selected).map((item) => item.id)).toEqual(["shortcuts"]);
    const filtered = buildPanelView(input(registryWithSettings(), { providers, selectedCategory: "shortcuts", query: "zzz-no-match" }));
    expect(filtered.selectedCategory).toBe("shortcuts");
    expect(filtered.emptyText).not.toBeNull();
    expect(filtered.nav.find((item) => item.id === "shortcuts")!.disabled).toBe(false);
  });

  it("drops a provider whose id equals a registered category or the placeholder", () => {
    const view = buildPanelView(input(registryWithSettings(), {
      providers: [{ id: "表示", label: "偽の表示" }, { id: THEME_PLACEHOLDER_ID, label: "偽のテーマ" }, { id: "shortcuts", label: "ショートカット" }]
    }));
    expect(view.nav.map((item) => item.id)).toEqual(["書き出し", "表示", "shortcuts", THEME_PLACEHOLDER_ID]);
    expect(view.nav.find((item) => item.id === "表示")!.label).toBe("表示");
  });

  it("is unchanged when no providers are given", () => {
    const view = buildPanelView(input(registryWithSettings()));
    expect(view.nav.map((item) => item.id)).toEqual(["書き出し", "表示", THEME_PLACEHOLDER_ID]);
  });
});

describe("panel DOM: provider categories (U7a)", () => {
  it("mounts each provider once into its own section after the setting list, with a heading and the nav item", () => {
    const rig = setup((log) => [fakeProvider("shortcuts", "ショートカット", log), fakeProvider("cheatsheet", "ショートカット一覧", log)]);
    expect(rig.log.mounted).toEqual(["shortcuts", "cheatsheet"]);
    const section = providerSection(rig.root, "shortcuts");
    expect(section.find((e) => e.tagName === "h3")!.textContent).toBe("ショートカット");
    expect(section.getAttribute("aria-labelledby")).toBe(section.find((e) => e.tagName === "h3")!.id);
    expect(section.id).toBe(rig.panel.getView().nav.find((item) => item.id === "shortcuts")!.anchorId);
    expect(section.find((e) => e.dataset.marker === "shortcuts")).toBeDefined();
    const main = rig.root.find((e) => e.className === "settings-panel-main")!;
    expect(main.children.map((child) => child.className)).toEqual([
      "settings-panel-search", "settings-panel-status", "settings-panel-list", "settings-panel-providers"
    ]);
    const navLabels = rig.root.findAll((e) => e.className === "settings-panel-nav-item").map((e) => e.textContent);
    expect(navLabels).toEqual(["書き出し", "表示", "ショートカット", "ショートカット一覧", "テーマ（0.2.2予定）"]);
    expect(navItem(rig.root, "shortcuts").disabled).toBe(false);
  });

  it("clicking a provider nav item selects it and scrolls to its section", () => {
    const rig = setup((log) => [fakeProvider("shortcuts", "ショートカット", log)]);
    navItem(rig.root, "shortcuts").click();
    expect(rig.panel.getSelectedCategory()).toBe("shortcuts");
    expect(navItem(rig.root, "shortcuts").getAttribute("aria-current")).toBe("true");
    expect(navItem(rig.root, "表示").getAttribute("aria-current")).toBeNull();
    expect(providerSection(rig.root, "shortcuts").scrolledIntoView).toBe(1);
  });

  it("selectCategory with a provider id works for the commands that open a category, and ignores unknown ids", () => {
    const rig = setup((log) => [fakeProvider("shortcuts", "ショートカット", log)]);
    rig.panel.selectCategory("shortcuts");
    expect(rig.panel.getSelectedCategory()).toBe("shortcuts");
    rig.panel.selectCategory("nope");
    rig.panel.selectCategory(THEME_PLACEHOLDER_ID);
    expect(rig.panel.getSelectedCategory()).toBe("shortcuts");
  });

  it("keeps the provider's DOM and state across setting re-renders, queries and registry changes", () => {
    const rig = setup((log) => [fakeProvider("shortcuts", "ショートカット", log)]);
    const marker = providerSection(rig.root, "shortcuts").find((e) => e.dataset.marker === "shortcuts")!;
    rig.panel.setQuery("文字");
    rig.registry.setValue("test.optimize", false);
    rig.panel.render();
    expect(providerSection(rig.root, "shortcuts").find((e) => e.dataset.marker === "shortcuts")).toBe(marker);
    expect(rig.log.mounted).toEqual(["shortcuts"]);
    expect(rig.log.disposed).toEqual([]);
  });

  it("does not filter provider sections by the panel's setting search", () => {
    const rig = setup((log) => [fakeProvider("shortcuts", "ショートカット", log)]);
    rig.panel.setQuery("zzz-no-match");
    expect(rig.root.findAll((e) => e.tagName === "article")).toHaveLength(0);
    expect(providerSection(rig.root, "shortcuts")).toBeDefined();
    expect(navItem(rig.root, "shortcuts").disabled).toBe(false);
  });

  it("disposes every provider handle with the panel", () => {
    const rig = setup((log) => [fakeProvider("a", "A", log), fakeProvider("b", "B", log)]);
    rig.panel.dispose();
    expect(rig.log.disposed.sort()).toEqual(["a", "b"]);
  });

  it("rejects duplicate provider ids", () => {
    const log: Log = { mounted: [], disposed: [], bodies: new Map() };
    expect(() => createSettingsPanelView({
      document: new FakeDocument() as unknown as Document,
      registry: new SettingsRegistry(),
      categoryProviders: [fakeProvider("a", "A", log), fakeProvider("a", "A2", log)]
    })).toThrow(/unique/u);
    expect(log.mounted).toEqual([]);
  });

  it("disposes the providers already mounted when a later one fails, and rethrows", () => {
    const log: Log = { mounted: [], disposed: [], bodies: new Map() };
    expect(() => createSettingsPanelView({
      document: new FakeDocument() as unknown as Document,
      registry: new SettingsRegistry(),
      categoryProviders: [fakeProvider("a", "A", log), fakeProvider("b", "B", log, { failMount: true })]
    })).toThrow("mount failed");
    expect(log.disposed).toEqual(["a"]);
  });

  it("hides (but keeps) a provider section whose id collides with a registered category", () => {
    const rig = setup((log) => [fakeProvider("表示", "偽の表示", log)]);
    expect(rig.log.disposed).toEqual([]);
    expect((providerSection(rig.root, "表示") as unknown as { hidden: boolean }).hidden).toBe(true);
    expect(rig.root.findAll((e) => e.className === "settings-panel-nav-item" && e.dataset.category === "表示")).toHaveLength(1);
  });

  it("removes the id attribute of a hidden provider section instead of leaving an empty one", () => {
    const rig = setup((log) => [fakeProvider("表示", "偽の表示", log), fakeProvider("extra", "追加", log)]);
    expect(providerSection(rig.root, "表示").removedAttributes).toContain("id");
    expect(providerSection(rig.root, "extra").removedAttributes).not.toContain("id");
    expect(providerSection(rig.root, "extra").id).not.toBe("");
  });

  it("answers the label of a provider category and null for any other id", () => {
    const rig = setup((log) => [fakeProvider("extra", "追加", log)]);
    expect(rig.panel.getProviderLabel("extra")).toBe("追加");
    expect(rig.panel.getProviderLabel("表示")).toBeNull();
    expect(rig.panel.getProviderLabel("無い")).toBeNull();
  });

  it("with no providers the panel structure is as before", () => {
    const rig = setup(() => []);
    expect(rig.root.findAll((e) => e.className.includes("settings-panel-provider"))).toHaveLength(1); // only the empty container
    expect(rig.panel.getView().nav.map((item) => item.id)).toEqual(["書き出し", "表示", THEME_PLACEHOLDER_ID]);
  });
});

describe("panel with the real shortcuts and cheat sheet categories", () => {
  function realSetup() {
    const doc = new FakeDocument();
    const registry = new SettingsRegistry();
    addSetting(registry, OPTIMIZE);
    const commands = new CommandRegistry();
    commands.register({ id: "maginalia.document.save", title: "保存" }, () => undefined);
    commands.register({ id: "maginalia.test.alpha", title: "テスト用コマンド" }, () => undefined);
    const keybindings = new KeybindingService(commands, { platform: "windows", storage: null });
    const shortcuts = createShortcutsCategory({ keybindings, getContext: () => ({}), platform: "windows" });
    const panel = createSettingsPanelView({
      document: doc as unknown as Document,
      registry,
      categoryProviders: [shortcuts.provider, createCheatsheetCategory({ keybindings, getContext: () => ({}), platform: "windows" })]
    });
    panels.push(panel);
    return { doc, registry, keybindings, shortcuts, panel, root: panel.element as unknown as FakeElement };
  }
  const recorder = (root: FakeElement, id: string) => root.find((e) => e.tagName === "input" && e.dataset.commandId === id && e.getAttribute("data-shortcut-recorder") !== null)!;

  it("offers the two categories after the settings and opens each by its provider id", () => {
    const rig = realSetup();
    expect(rig.panel.getView().nav.map((item) => item.id)).toEqual(["表示", "shortcuts", "cheatsheet", THEME_PLACEHOLDER_ID]);
    rig.panel.selectCategory("cheatsheet");
    expect(rig.panel.getSelectedCategory()).toBe("cheatsheet");
    expect(rig.root.findAll((e) => e.tagName === "article" && e.className === "cheatsheet-row")).toHaveLength(2);
    expect(rig.root.findAll((e) => e.tagName === "article" && e.className === "shortcuts-row")).toHaveLength(2);
  });

  it("a recording in progress survives a settings change that re-renders the setting list", () => {
    const rig = realSetup();
    const input = recorder(rig.root, "maginalia.test.alpha");
    rig.doc.activeElement = input;
    for (const handler of input.listeners.get("focus") ?? []) handler({ type: "focus" });
    expect(input.dataset.recording).toBe("true");
    expect(rig.shortcuts.isRecording()).toBe(true);

    rig.registry.setValue("test.optimize", false);
    rig.panel.render();

    expect(recorder(rig.root, "maginalia.test.alpha")).toBe(input);
    expect(input.dataset.recording).toBe("true");
    expect(rig.shortcuts.isRecording()).toBe(true);
    rig.panel.dispose();
    expect(rig.shortcuts.isRecording()).toBe(false);
  });
});
