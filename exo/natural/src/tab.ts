import type { DockviewPanelApi, ITabRenderer, TabPartInitParameters } from "dockview-core";

/** Name the dock uses for natural's tab (set as `tabComponent` on each panel and as the dock's default). */
export const TAB_COMPONENT = "natural.tab";
export const TAB_CLOSE_LABEL = "閉じる";

/**
 * natural's tab: the panel title plus a close button. The button shows a × (Product Owner, 2026-12-25) and says 閉じる in
 * its tooltip and its accessible name.
 * The selected tab gets a 2px underline in --exo-accent (styled through dockview's `.dv-active-tab` wrapper class,
 * which dockview toggles itself). Pure DOM; no state beyond the title.
 */
export class NaturalTab implements ITabRenderer {
  public readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly close: HTMLButtonElement;
  private api: DockviewPanelApi | null = null;
  private offTitle: { dispose(): void } | null = null;

  public constructor(doc: Document = document, onClose?: (panelId: string) => void) {
    this.element = doc.createElement("div");
    this.element.className = "exo-natural-tab";

    this.title = doc.createElement("span");
    this.title.className = "exo-natural-tab-title";

    this.close = doc.createElement("button");
    this.close.type = "button";
    this.close.className = "exo-natural-tab-close";
    this.close.title = TAB_CLOSE_LABEL;
    this.close.append(cross(doc));
    // Keep the click and the pointer-down from starting a tab drag or re-selecting the tab.
    this.close.addEventListener("pointerdown", (event) => event.stopPropagation());
    this.close.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.api === null) return;
      if (onClose === undefined) this.api.close();
      else onClose(this.api.id);
    });

    // The grip says "this can be dragged"; the whole tab is the handle.
    const grip = doc.createElement("span");
    grip.className = "exo-natural-tab-grip";
    grip.textContent = "⠿";
    grip.setAttribute("aria-hidden", "true");

    this.element.append(grip, this.title, this.close);
  }

  public init(parameters: TabPartInitParameters): void {
    this.api = parameters.api;
    this.element.setAttribute("data-tab-panel", parameters.api.id);
    this.setTitle(parameters.title);
    this.offTitle?.dispose();
    this.offTitle = parameters.api.onDidTitleChange((event) => this.setTitle(event.title));
  }

  public dispose(): void {
    this.offTitle?.dispose();
    this.offTitle = null;
    this.api = null;
  }

  private setTitle(title: string): void {
    this.title.textContent = title;
    this.title.title = title;
    this.close.setAttribute("aria-label", `${title}を${TAB_CLOSE_LABEL}`);
  }
}

function cross(doc: Document): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = doc.createElementNS(namespace, "svg");
  icon.setAttribute("viewBox", "0 0 10 10");
  icon.setAttribute("aria-hidden", "true");
  const line = doc.createElementNS(namespace, "path");
  line.setAttribute("d", "M1 1 9 9M9 1 1 9");
  icon.append(line);
  return icon;
}
