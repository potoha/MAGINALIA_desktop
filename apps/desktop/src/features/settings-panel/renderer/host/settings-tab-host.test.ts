import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsRegistry } from "../../../../renderer/settings-registry";
import { createSettingsPanelView, type SettingsPanelView } from "../panel/panel-view";
import { DIRECTION, FONT_SIZE, HEADER, OPTIMIZE, addSetting } from "../panel/test-support";
import { buildCentralTabCss, createDomCentralTabHost, type CentralTabHost } from "./central-tab-host";
import { FakeMutationObserver, HostFakeDocument, type HostFakeElement } from "./host-fake-dom";
import { createSettingsTabHost, type SettingsTabHost, type SettingsTabHostOptions, type SettingsTabState } from "./settings-tab-host";

// The DOM is a hand-made model (node environment, no jsdom). The existing renderer's tab strip is replicated by
// renderStrip() below from renderer/main.ts:2702-2778. Real layout, CSS, native focus and the platform
// MutationObserver timing are NOT VERIFIED here; only the Electron smoke (U10) can verify them.

interface DocSpec {
  readonly id: string;
  readonly viewId: string;
  readonly name: string;
}
const A: DocSpec = { id: "doc-a", viewId: "view-a", name: "a.md" };
const B: DocSpec = { id: "doc-b", viewId: "view-b", name: "b.md" };

interface Rig {
  readonly doc: HostFakeDocument;
  readonly editorArea: HostFakeElement;
  readonly strip: HostFakeElement;
  readonly editor: HostFakeElement;
  readonly serviceView: HostFakeElement;
  readonly registry: SettingsRegistry;
  readonly central: CentralTabHost;
  readonly host: SettingsTabHost;
  readonly panels: SettingsPanelView[];
  readonly states: SettingsTabState[];
  readonly observers: FakeMutationObserver[];
  renderStrip(docs: readonly DocSpec[], activeId: string | null, extraDirty?: boolean): void;
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

let rigs: Rig[] = [];
afterEach(() => {
  for (const rig of rigs) rig.host.dispose();
  rigs = [];
});

function setup(extra: Partial<SettingsTabHostOptions> = {}, centralExtra: { fallbackFocus?: () => HTMLElement | null } = {}): Rig {
  const doc = new HostFakeDocument();
  const make = (tag: string, id?: string, className?: string): HostFakeElement => {
    const element = doc.createElement(tag);
    if (id !== undefined) element.id = id;
    if (className !== undefined) element.className = className;
    return element;
  };
  const editorArea = make("section", undefined, "editor-area");
  const strip = make("nav", "document-tabs", "document-tabs");
  strip.setAttribute("role", "tablist");
  strip.hidden = true;
  const editor = make("section", "editor", "editor");
  const serviceView = make("section", "central-service-view", "central-service-view");
  serviceView.hidden = true;
  editorArea.append(strip, make("div", "editor-utility-bar"), make("div", "document-presentation-controls"), editor, make("section", "export-preview"), serviceView);
  doc.body.append(editorArea);

  const registry = new SettingsRegistry();
  addSetting(registry, DIRECTION);
  addSetting(registry, OPTIMIZE);
  addSetting(registry, FONT_SIZE);
  addSetting(registry, HEADER);

  const observers: FakeMutationObserver[] = [];
  const central = createDomCentralTabHost({
    document: doc as unknown as Document,
    tabStrip: strip as unknown as HTMLElement,
    createObserver: (callback) => {
      const observer = new FakeMutationObserver(callback);
      observers.push(observer);
      return observer;
    },
    ...centralExtra
  });
  const panels: SettingsPanelView[] = [];
  const states: SettingsTabState[] = [];
  const host = createSettingsTabHost({
    centralTabHost: central,
    createPanel: () => {
      const panel = createSettingsPanelView({ document: doc as unknown as Document, registry });
      panels.push(panel);
      return panel;
    },
    onStateChange: (state) => states.push(state),
    ...extra
  });

  const rig: Rig = {
    doc, editorArea, strip, editor, serviceView, registry, central, host, panels, states, observers,
    // Mirrors renderDocumentTabs: replaceChildren(), one div.document-tab per view, then strip.hidden.
    renderStrip(docs, activeId): void {
      strip.replaceChildren();
      for (const spec of docs) {
        const tab = make("div", undefined, "document-tab");
        tab.dataset.documentTab = spec.id;
        tab.dataset.documentViewId = spec.viewId;
        tab.setAttribute("role", "presentation");
        tab.classList.toggle("active", spec.id === activeId);
        const activate = make("button", undefined, "document-tab-label");
        activate.type = "button";
        activate.setAttribute("role", "tab");
        activate.setAttribute("aria-selected", String(spec.id === activeId));
        activate.textContent = spec.name;
        // executeCommand() is async, so the session change (and the rebuild) arrives later.
        activate.addEventListener("click", () => { void Promise.resolve().then(() => rig.renderStrip(docs, spec.id)); });
        const close = make("button", undefined, "document-tab-close");
        close.setAttribute("aria-label", `Close ${spec.name}`);
        close.textContent = "×";
        close.addEventListener("click", () => undefined);
        tab.append(activate, close);
        strip.append(tab);
      }
      strip.hidden = docs.length === 0;
    }
  };
  rigs.push(rig);
  return rig;
}

const own = (rig: Rig): HostFakeElement[] => (rig.strip.children as HostFakeElement[]).filter((child) => child.hasAttribute("data-settings-panel-tab"));
const settingsLabel = (rig: Rig): HostFakeElement => rig.doc.getElementById("settings-panel-tab")!;
const panelHost = (rig: Rig): HostFakeElement | null => rig.doc.getElementById("settings-panel-host");
const docLabel = (rig: Rig, name: string): HostFakeElement =>
  rig.strip.find((e) => e.className === "document-tab-label" && e.textContent === name) as HostFakeElement;
const docSelected = (rig: Rig, name: string): string | null => docLabel(rig, name).getAttribute("aria-selected");
const isOpenAttr = (rig: Rig): boolean => rig.editorArea.hasAttribute("data-settings-open");

// SET-01.
describe("settings tab host: opening (SET-01)", () => {
  it("opens one tab that follows the existing tab contract, with its panel in the editor area", () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();

    const tabs = own(rig);
    expect(tabs).toHaveLength(1);
    const tab = tabs[0]!;
    expect([tab.tagName, tab.className, tab.getAttribute("role")]).toEqual(["div", "document-tab active", "presentation"]);
    const label = settingsLabel(rig);
    expect([label.tagName, label.type, label.className, label.getAttribute("role"), label.getAttribute("aria-selected")]).toEqual(["button", "button", "document-tab-label", "tab", "true"]);
    expect(label.getAttribute("aria-controls")).toBe("settings-panel-host");
    expect(label.textContent).toBe("設定");
    const close = tab.children[1]!;
    expect([close.tagName, close.type, close.className, close.getAttribute("aria-label")]).toEqual(["button", "button", "document-tab-close", "設定を閉じる"]);

    const host = panelHost(rig)!;
    expect(host.parentElement).toBe(rig.editorArea);
    expect([host.tagName, host.getAttribute("role"), host.getAttribute("aria-labelledby"), host.hidden]).toEqual(["section", "tabpanel", "settings-panel-tab", false]);
    expect(host.children[0]).toBe(rig.panels[0]!.element);
    expect(isOpenAttr(rig)).toBe(true);
    expect(rig.host.isOpen()).toBe(true);
    expect(rig.host.isSelected()).toBe(true);
    expect(rig.doc.activeElement).toBe(label);
  });

  it("is a tab, not a modal: it does not touch the editor, the preview or the Reviewer view", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    expect(rig.editor.hidden).toBe(false);
    expect(rig.serviceView.hidden).toBe(true);
    const css = buildCentralTabCss("settings");
    expect(css).toContain(".editor-area[data-settings-open] > #editor");
    expect(css).toContain(".editor-area[data-settings-open] > #export-preview");
    expect(css).not.toContain("central-service-view");
  });

  it("stays reachable when no document is open (the strip is hidden by the existing renderer in that case)", () => {
    const rig = setup();
    rig.renderStrip([], null);
    expect(rig.strip.hidden).toBe(true);
    rig.host.openSettingsTab();
    expect(rig.strip.hidden).toBe(false);
    rig.host.closeSettingsTab();
    expect(rig.strip.hidden).toBe(true);
  });

  it("is single: opening again reuses the tab and the panel", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    const first = own(rig)[0];
    rig.host.openSettingsTab();
    rig.host.openSettingsTab({ category: "書き出し" });
    expect(own(rig)).toHaveLength(1);
    expect(own(rig)[0]).toBe(first);
    expect(rig.panels).toHaveLength(1);
    expect(rig.doc.body.findAll((e) => e.id === "settings-panel-host")).toHaveLength(1);
  });

  it("brings an existing but unselected tab to the front instead of creating another", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    docLabel(rig, "b.md").click();
    await flush();
    expect(rig.host.isSelected()).toBe(false);
    rig.host.openSettingsTab();
    expect(own(rig)).toHaveLength(1);
    expect(rig.panels).toHaveLength(1);
    expect(rig.host.isSelected()).toBe(true);
    expect(isOpenAttr(rig)).toBe(true);
  });

  it("passes the category and query to the panel once it is visible, and can focus the search box", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab({ category: "書き出し", focus: "search" });
    const panel = rig.panels[0]!;
    expect(panel.getSelectedCategory()).toBe("書き出し");
    const search = (panel.element as unknown as HostFakeElement).find((e) => e.className === "settings-panel-search-input")!;
    expect(rig.doc.activeElement).toBe(search);
    rig.host.openSettingsTab({ query: "ヘッダー" });
    expect(panel.getView().sections.flatMap((section) => section.rows.map((row) => row.id))).toEqual([HEADER.id]);
    expect(rig.host.getPanel()).toBe(panel);
  });

  it("reports state changes once per change", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    rig.host.openSettingsTab();
    docLabel(rig, "b.md").click();
    await flush();
    rig.host.closeSettingsTab();
    expect(rig.states).toEqual([
      { open: true, selected: true },
      { open: true, selected: false },
      { open: false, selected: false }
    ]);
  });
});

describe("settings tab host: following renderDocumentTabs", () => {
  it("re-inserts the same tab after the strip is rebuilt, selected state intact", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    const tab = own(rig)[0];
    rig.renderStrip([A, B], A.id);
    expect(own(rig)).toHaveLength(0); // between the rebuild and the observer callback; no paint can happen here
    await flush();
    expect(own(rig)).toEqual([tab]);
    expect(rig.strip.children.at(-1)).toBe(tab);
    expect(settingsLabel(rig).getAttribute("aria-selected")).toBe("true");
    expect(panelHost(rig)!.hidden).toBe(false);
    expect(isOpenAttr(rig)).toBe(true);
    expect(rig.host.isSelected()).toBe(true);
  });

  it("survives a burst of rebuilds without duplicating the tab or looping", async () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    for (let i = 0; i < 5; i += 1) rig.renderStrip([A, B], A.id);
    await flush();
    await flush();
    expect(own(rig)).toHaveLength(1);
    expect(rig.strip.children).toHaveLength(3);
    const deliveries = rig.observers[0]!.deliveries;
    await flush();
    await flush();
    expect(rig.observers[0]!.deliveries).toBe(deliveries); // the re-insertion settled; nothing keeps firing
    expect(deliveries).toBeLessThanOrEqual(2);
  });

  it("keeps the strip visible when a rebuild leaves no document tabs", async () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    rig.renderStrip([], null);
    await flush();
    expect(own(rig)).toHaveLength(1);
    expect(rig.strip.hidden).toBe(false);
    expect(rig.host.isSelected()).toBe(true);
  });

  it("does not leave the document tabs looking selected while the panel is in front, and restores them after", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    expect([docSelected(rig, "a.md"), docSelected(rig, "b.md")]).toEqual(["false", "false"]);
    rig.renderStrip([A, B], A.id);
    await flush();
    expect([docSelected(rig, "a.md"), docSelected(rig, "b.md")]).toEqual(["false", "false"]);
    expect(buildCentralTabCss("settings")).toContain(".editor-area[data-settings-open] .document-tab.active:not([data-settings-panel-tab])");
    rig.host.closeSettingsTab();
    expect([docSelected(rig, "a.md"), docSelected(rig, "b.md")]).toEqual(["true", "false"]);
  });

  it("keeps the panel in front across rebuilds that do not change the active document", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    rig.renderStrip([A, B], A.id);
    await flush();
    rig.renderStrip([B, A], A.id); // reorder only
    await flush();
    expect(rig.host.isSelected()).toBe(true);
  });

  it("gives way to a document that becomes active by other means (explorer open, tab switch, active tab closed)", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    rig.renderStrip([A, B], B.id);
    await flush();
    expect(rig.host.isSelected()).toBe(false);
    expect(isOpenAttr(rig)).toBe(false);
    expect(panelHost(rig)!.hidden).toBe(true);
    expect(own(rig)).toHaveLength(1);
    expect(docSelected(rig, "b.md")).toBe("true");
    expect(settingsLabel(rig).getAttribute("aria-selected")).toBe("false");
    expect(rig.host.isOpen()).toBe(true);
  });

  it("does not re-insert anything after close or dispose", async () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    rig.host.closeSettingsTab();
    rig.renderStrip([A], A.id);
    await flush();
    expect(own(rig)).toHaveLength(0);

    rig.host.openSettingsTab();
    rig.host.dispose();
    rig.renderStrip([A], A.id);
    await flush();
    expect(own(rig)).toHaveLength(0);
    expect(panelHost(rig)).toBeNull();
  });
});

describe("settings tab host: mutual exclusion with document tabs", () => {
  it("hides the panel when a document tab is chosen, even the one that was already active, and keeps the settings tab", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    docLabel(rig, "a.md").click(); // already-active document: no session change would follow
    expect(rig.host.isSelected()).toBe(false);
    expect(panelHost(rig)!.hidden).toBe(true);
    expect(isOpenAttr(rig)).toBe(false);
    expect(own(rig)).toHaveLength(1);
    expect(docSelected(rig, "a.md")).toBe("true");
    await flush();
    expect(rig.host.isSelected()).toBe(false);
  });

  it("selects the panel again from its own tab and masks the document tabs again", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    docLabel(rig, "b.md").click();
    await flush();
    expect(docSelected(rig, "b.md")).toBe("true");
    settingsLabel(rig).click();
    expect(rig.host.isSelected()).toBe(true);
    expect(panelHost(rig)!.hidden).toBe(false);
    expect([docSelected(rig, "a.md"), docSelected(rig, "b.md")]).toEqual(["false", "false"]);
    expect(isOpenAttr(rig)).toBe(true);
  });

  it("does not deselect when a document tab's close button is pressed", () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    const close = rig.strip.find((e) => e.className === "document-tab-close") as HostFakeElement;
    close.click();
    expect(rig.host.isSelected()).toBe(true);
  });

  it("asks the caller to dismiss the Reviewer service view on every open request and never touches it itself", () => {
    const dismiss = vi.fn();
    const rig = setup({ dismissServiceView: dismiss });
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    rig.host.openSettingsTab();
    expect(dismiss).toHaveBeenCalledTimes(2);
    expect(rig.serviceView.hidden).toBe(true);
    rig.host.closeSettingsTab();
    expect(rig.serviceView.hidden).toBe(true);
  });

  it("opens even when dismissing the service view throws or rejects", async () => {
    const throwing = setup({ dismissServiceView: () => { throw new Error("boom"); } });
    throwing.renderStrip([A], A.id);
    expect(() => throwing.host.openSettingsTab()).not.toThrow();
    expect(throwing.host.isSelected()).toBe(true);
    const rejecting = setup({ dismissServiceView: () => Promise.reject(new Error("boom")) });
    rejecting.renderStrip([A], A.id);
    rejecting.host.openSettingsTab();
    await flush();
    expect(rejecting.host.isSelected()).toBe(true);
  });
});

describe("settings tab host: closing and focus return (SET-01)", () => {
  it("closes from the close button, removes tab, panel and open flag, and disposes the panel", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    const dispose = vi.spyOn(rig.panels[0]!, "dispose");
    (own(rig)[0]!.children[1] as HostFakeElement).click();
    expect(rig.host.isOpen()).toBe(false);
    expect(own(rig)).toHaveLength(0);
    expect(panelHost(rig)).toBeNull();
    expect(isOpenAttr(rig)).toBe(false);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(rig.doc.head.children).toHaveLength(0);
    expect(rig.doc.listenerCount("focusin")).toBe(0);
    expect(rig.host.getPanel()).toBeNull();
  });

  it("can be reopened after closing, with a new panel", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    rig.host.closeSettingsTab();
    rig.host.openSettingsTab();
    expect(rig.panels).toHaveLength(2);
    expect(own(rig)).toHaveLength(1);
    expect(rig.host.isSelected()).toBe(true);
  });

  it("returns focus to the previously focused document tab, even though the rebuild replaced its element", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    const original = docLabel(rig, "a.md");
    original.focus();
    rig.host.openSettingsTab();
    rig.renderStrip([A, B], A.id);
    await flush();
    expect(original.isConnected).toBe(false);
    rig.host.closeSettingsTab();
    const after = docLabel(rig, "a.md");
    expect(after).not.toBe(original);
    expect(rig.doc.activeElement).toBe(after);
  });

  it("returns focus to the previously focused element when it still exists", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    const field = rig.doc.createElement("button");
    rig.editorArea.append(field);
    field.focus();
    rig.host.openSettingsTab();
    rig.host.closeSettingsTab();
    expect(rig.doc.activeElement).toBe(field);
  });

  it("uses an explicit returnFocusTo, which covers a transient opener such as the Command Palette", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    const palette = rig.doc.createElement("input");
    rig.doc.body.append(palette);
    palette.focus();
    const target = rig.doc.createElement("button");
    rig.editorArea.append(target);
    rig.host.openSettingsTab({ returnFocusTo: target as unknown as HTMLElement });
    rig.host.closeSettingsTab();
    expect(rig.doc.activeElement).toBe(target);
  });

  it("falls back to the active document tab when the previous element is gone", () => {
    const rig = setup();
    rig.renderStrip([A, B], B.id);
    const palette = rig.doc.createElement("input");
    rig.doc.body.append(palette);
    palette.focus();
    rig.host.openSettingsTab();
    palette.remove();
    rig.host.closeSettingsTab();
    expect(rig.doc.activeElement).toBe(docLabel(rig, "b.md"));
  });

  it("uses the fallback focus target when there is no document tab at all", () => {
    const fallback = { value: null as HostFakeElement | null };
    const rig = setup({}, { fallbackFocus: () => fallback.value as unknown as HTMLElement });
    rig.renderStrip([], null);
    fallback.value = rig.doc.createElement("button");
    rig.editorArea.append(fallback.value);
    rig.host.openSettingsTab();
    rig.host.closeSettingsTab();
    expect(rig.doc.activeElement).toBe(fallback.value);
  });

  it("does not move focus when the tab is closed while a document is in front", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    docLabel(rig, "b.md").click();
    await flush();
    const editorField = rig.doc.createElement("button");
    rig.editor.append(editorField);
    editorField.focus();
    rig.host.closeSettingsTab();
    expect(rig.doc.activeElement).toBe(editorField);
  });

  it("returns focus to the active document tab when the unselected settings tab is closed by its focused close button", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    docLabel(rig, "a.md").focus();
    rig.host.openSettingsTab();
    docLabel(rig, "b.md").click();
    await flush();
    expect(rig.host.isSelected()).toBe(false);
    const close = own(rig)[0]!.children[1] as HostFakeElement;
    close.focus();
    close.click();
    expect(rig.host.isOpen()).toBe(false);
    expect(rig.doc.activeElement).toBe(docLabel(rig, "b.md"));
  });

  it("does not move focus when the unselected settings tab is closed while focus is elsewhere", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    docLabel(rig, "b.md").click();
    await flush();
    const editorField = rig.doc.createElement("button");
    rig.editor.append(editorField);
    editorField.focus();
    rig.host.closeSettingsTab();
    expect(rig.doc.activeElement).toBe(editorField);
  });

  it("does not move focus on dispose", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    const field = rig.doc.createElement("button");
    rig.editorArea.append(field);
    rig.host.openSettingsTab();
    field.focus();
    rig.host.dispose();
    expect(rig.doc.activeElement).toBe(field);
  });
});

describe("settings tab host: focus across redraws", () => {
  it("restores focus on the settings tab when the rebuild removed it while focused", async () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    expect(rig.doc.activeElement).toBe(settingsLabel(rig));
    rig.renderStrip([A], A.id);
    expect(rig.doc.activeElement).toBeNull();
    await flush();
    expect(rig.doc.activeElement).toBe(settingsLabel(rig));
  });

  it("does not steal focus that moved elsewhere before the rebuild", async () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    const other = rig.doc.createElement("button");
    rig.editorArea.append(other);
    other.focus();
    rig.renderStrip([A], A.id);
    await flush();
    expect(rig.doc.activeElement).toBe(other);
  });

  it("does not steal focus when the focused element was a document tab that the rebuild destroyed", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    rig.host.openSettingsTab();
    docLabel(rig, "b.md").focus();
    rig.renderStrip([A, B], A.id);
    await flush();
    expect(rig.doc.activeElement).toBeNull();
  });
});

describe("settings tab host: review follow-ups", () => {
  it("does not hide the drag-over indicator of the active document tab", () => {
    expect(buildCentralTabCss("settings")).toContain(".document-tab.active:not([data-settings-panel-tab]):not(.drag-over)");
  });

  it("reports the deselection only after the tab was re-inserted and the view was reconciled", async () => {
    const rig = setup();
    rig.renderStrip([A, B], A.id);
    let reinserted: boolean | null = null;
    let panelOpenAttr: boolean | null = null;
    const central = rig.central.addTab(
      { id: "extra", label: "x", closeLabel: "y", panel: rig.doc.createElement("div") as unknown as HTMLElement },
      {
        onSelectedChange: (selected) => {
          if (selected) return;
          reinserted = rig.doc.getElementById("extra-panel-tab")?.parentElement?.parentElement === rig.strip;
          panelOpenAttr = rig.editorArea.hasAttribute("data-extra-open");
        },
        onCloseRequested: () => undefined
      }
    );
    central.select();
    rig.renderStrip([A, B], B.id);
    await flush();
    expect(central.isSelected()).toBe(false);
    expect(reinserted).toBe(true);
    expect(panelOpenAttr).toBe(false);
    central.remove();
  });

  it("disposes the panel and resets its state when adding the tab throws, and can open again afterwards", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    let failing = true;
    const failingCentral: CentralTabHost = {
      addTab: (spec, callbacks) => {
        if (failing) throw new Error("addTab failed");
        return rig.central.addTab(spec, callbacks);
      },
      dispose: () => undefined
    };
    const states: SettingsTabState[] = [];
    const panels: SettingsPanelView[] = [];
    const disposeSpies: Array<ReturnType<typeof vi.spyOn>> = [];
    const host = createSettingsTabHost({
      centralTabHost: failingCentral,
      createPanel: () => {
        const panel = createSettingsPanelView({ document: rig.doc as unknown as Document, registry: rig.registry });
        disposeSpies.push(vi.spyOn(panel, "dispose"));
        panels.push(panel);
        return panel;
      },
      onStateChange: (state) => states.push(state)
    });
    expect(() => host.openSettingsTab()).toThrow(/addTab failed/u);
    expect(disposeSpies[0]).toHaveBeenCalledTimes(1);
    expect(host.isOpen()).toBe(false);
    expect(host.getPanel()).toBeNull();
    expect(states).toHaveLength(0);
    failing = false;
    host.openSettingsTab();
    expect(host.isOpen()).toBe(true);
    expect(panels).toHaveLength(2);
    expect(host.getPanel()).toBe(panels[1]);
    host.dispose();
  });
});

describe("settings tab host: contract with the real renderDocumentTabs (renderer/main.ts, read only)", () => {
  const main = readFileSync(path.join(__dirname, "../../../../renderer/main.ts"), "utf8");
  const renderFn = main.slice(main.indexOf("function renderDocumentTabs("));

  it("keeps the markup the host mounts into: a tablist #document-tabs directly under .editor-area", () => {
    expect(main).toMatch(/<section class="editor-area"[^>]*>\s*<nav id="document-tabs"[^>]*role="tablist"/u);
    expect(main).toMatch(/requiredElement<HTMLElement>\("#document-tabs"\)/u);
  });

  it("still rebuilds the strip with replaceChildren() and hides it when no document is open", () => {
    expect(renderFn).toContain("documentTabs.replaceChildren()");
    expect(renderFn).toContain("documentTabs.append(tab)");
    expect(renderFn).toMatch(/documentTabs\.hidden = mainViews\.length === 0/u);
  });

  it("still builds the tab structure and attributes the host mirrors and reads", () => {
    expect(renderFn).toContain('tab.className = "document-tab"');
    expect(renderFn).toContain('tab.setAttribute("role", "presentation")');
    expect(renderFn).toContain("tab.dataset.documentTab = ");
    expect(renderFn).toContain("tab.dataset.documentViewId = ");
    expect(renderFn).toContain('tab.classList.toggle("active"');
    expect(renderFn).toContain('activate.className = "document-tab-label"');
    expect(renderFn).toContain('activate.setAttribute("role", "tab")');
    expect(renderFn).toContain('activate.setAttribute("aria-selected"');
    expect(renderFn).toContain('close.className = "document-tab-close"');
    expect(renderFn).toContain("tab.append(activate, close)");
    expect(renderFn).toContain('"drag-over"');
  });
});

describe("settings tab host: module boundary (SET-12) and keyboard contract", () => {
  const hostDir = __dirname;
  const read = (name: string): string => readFileSync(path.join(hostDir, name), "utf8");

  it("keeps all knowledge of the central pane's DOM in central-tab-host.ts", () => {
    const settingsHost = read("settings-tab-host.ts");
    expect(settingsHost).not.toMatch(/document-tab|editor-area|central-service-view|querySelector|getElementById|MutationObserver/u);
    expect(read("central-tab-host.ts")).toMatch(/document-tabs/u);
  });

  it("uses native buttons for the tab and its close control, so focus and Enter/Space activation come from the platform", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.openSettingsTab();
    expect(settingsLabel(rig).tagName).toBe("button");
    expect(own(rig)[0]!.children[1]!.tagName).toBe("button");
  });

  it("rejects a second extra tab and an invalid id at the CentralTabHost level", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    const spec = { id: "settings", label: "x", closeLabel: "y", panel: rig.doc.createElement("div") as unknown as HTMLElement };
    const callbacks = { onSelectedChange: () => undefined, onCloseRequested: () => undefined };
    const handle = rig.central.addTab(spec, callbacks);
    expect(() => rig.central.addTab(spec, callbacks)).toThrow(/one extra/u);
    handle.remove();
    expect(() => rig.central.addTab({ ...spec, id: "Bad Id" }, callbacks)).toThrow(/Invalid central tab id/u);
  });

  it("refuses to open after dispose", () => {
    const rig = setup();
    rig.renderStrip([A], A.id);
    rig.host.dispose();
    rig.host.openSettingsTab();
    expect(rig.host.isOpen()).toBe(false);
    expect(own(rig)).toHaveLength(0);
  });
});
