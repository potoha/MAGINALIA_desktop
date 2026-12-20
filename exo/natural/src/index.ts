import { createDockview, type DockviewApi, type GroupPanelPartInitParameters, type IContentRenderer } from "dockview-core";
import type { ExoDeactivate, ExoDisposer, ExoModule, ExoProtocol } from "@maginalia/exo-protocol";
import {
  INPUT_BAR_ARIA_LABEL,
  INPUT_BAR_LABEL,
  PALETTE_COMMAND_ID,
  paletteShortcutText
} from "./input-bar";
import { NaturalTab, TAB_COMPONENT } from "./tab";
import "./styles/tokens.css";
import "./styles/bridge-dockview.css";
import "./styles/dockview-structural.css";
import "./styles/natural.css";

/** Component name the dock uses for the one document panel (N1). Later stages add the other panels. */
export const EDITOR_COMPONENT = "natural.editor";
export const EDITOR_PANEL_ID = "natural.editor";
export const EDITOR_PANEL_TITLE = "原稿";

/** Dock theme: our own class only. dockview's bundled theme classes are never used (design §4.4). */
const DOCK_THEME = { name: "natural", className: "exo-natural-theme" } as const;

/** The panel that hosts the document editor. Core owns the editor; this panel only gives it a place to live. */
class EditorPanel implements IContentRenderer {
  public readonly element: HTMLElement;
  private release: ExoDisposer | null = null;

  public constructor(private readonly exo: ExoProtocol, doc: Document) {
    this.element = doc.createElement("div");
    this.element.className = "exo-natural-editor-host";
    this.element.setAttribute("data-exo-editor-host", "");
  }

  public init(_parameters: GroupPanelPartInitParameters): void {
    this.release = this.exo.toolkit.mountEditor(this.element);
  }

  public dispose(): void {
    this.release?.();
    this.release = null;
  }
}

function buildTopBar(exo: ExoProtocol, doc: Document): { readonly element: HTMLElement; dispose(): void } {
  const bar = doc.createElement("header");
  bar.className = "exo-natural-topbar";

  const brand = doc.createElement("span");
  brand.className = "exo-natural-brand";
  brand.textContent = "MAGINALIA";

  const inputBar = doc.createElement("button");
  inputBar.type = "button";
  inputBar.className = "exo-natural-inputbar";
  inputBar.setAttribute("aria-label", INPUT_BAR_ARIA_LABEL);
  const label = doc.createElement("span");
  label.className = "exo-natural-inputbar-label";
  label.textContent = INPUT_BAR_LABEL;
  const hint = doc.createElement("kbd");
  hint.className = "exo-natural-inputbar-shortcut";
  hint.textContent = paletteShortcutText(exo.commands.keybindingFor(PALETTE_COMMAND_ID));
  inputBar.append(label, hint);
  inputBar.addEventListener("click", () => exo.toolkit.openPalette());

  // The shortcut can be rebound at runtime; the hint follows the registry.
  const offCommands = exo.commands.onDidChange(() => {
    hint.textContent = paletteShortcutText(exo.commands.keybindingFor(PALETTE_COMMAND_ID));
  });

  bar.append(brand, inputBar);
  return { element: bar, dispose: offCommands };
}

/**
 * natural, stage N1: a dock holding one panel (the document editor) and a placeholder input bar that opens the
 * palette. Everything else (panels, menus, floating, layouts, themes) arrives in later stages.
 */
export const natural: ExoModule = {
  activate(exo: ExoProtocol, root: HTMLElement): ExoDeactivate {
    const doc = root.ownerDocument;
    root.classList.add("exo-natural");
    root.setAttribute("data-exo", "natural");

    const topBar = buildTopBar(exo, doc);
    const dockHost = doc.createElement("div");
    dockHost.className = "exo-natural-dock";
    root.append(topBar.element, dockHost);

    let api: DockviewApi | null = null;
    try {
      api = createDockview(dockHost, {
        theme: DOCK_THEME,
        defaultTabComponent: TAB_COMPONENT,
        createTabComponent: ({ name }) => (name === TAB_COMPONENT ? new NaturalTab(doc) : undefined),
        createComponent: ({ name }) => {
          if (name === EDITOR_COMPONENT) return new EditorPanel(exo, doc);
          throw new Error(`natural: unknown panel component "${name}"`);
        }
      });
      api.addPanel({
        id: EDITOR_PANEL_ID,
        component: EDITOR_COMPONENT,
        title: EDITOR_PANEL_TITLE,
        tabComponent: TAB_COMPONENT,
        // Keep the editor attached while its tab is inactive or the group moves; it holds live editor state.
        renderer: "always"
      });
    } catch (error: unknown) {
      topBar.dispose();
      root.replaceChildren();
      root.classList.remove("exo-natural");
      root.removeAttribute("data-exo");
      throw error;
    }

    const dock = api;
    return () => {
      topBar.dispose();
      // Disposing the dock disposes the panel, which hands the editor back to core.
      dock.dispose();
      root.replaceChildren();
      root.classList.remove("exo-natural");
      root.removeAttribute("data-exo");
    };
  }
};

export const activate: ExoModule["activate"] = (exo, root) => natural.activate(exo, root);
