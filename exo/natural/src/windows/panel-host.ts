/**
 * Child-window side of a panel window: one frame of tabs (no splitting, floating or dragging between windows), the
 * panels drawn from state, commands run through core. Runs in the child page's realm, like host.ts.
 */
import { createDockview, type IContentRenderer, type IHeaderActionsRenderer, type GroupPanelPartInitParameters } from "dockview-core";
import type { ExoAction } from "@maginalia/exo-protocol";
import { createPanelView, panelContent, panelDefinitions, type PanelInstance } from "../panels";
import { createRunner, disabledCommands } from "@maginalia/toolkit";
import { NaturalTab, TAB_COMPONENT } from "../tab";
import { actionMenu, button, el, type MenuEntry } from "../ui";
import type { PanelWindowSession } from "./manager";
import { panelWindowTitle } from "./titles";

export const RETURN_WINDOW_LABEL = "メインのウィンドウに戻す";

/** Fills `content` with the session's panels. */
export function mountPanels(doc: Document, content: HTMLElement, session: PanelWindowSession): void {
  const { exo } = session;
  content.classList.add("exo-natural-panelwin");
  const header = el(doc, "header", "exo-natural-panelwin-header");
  const back = button(doc, RETURN_WINDOW_LABEL, () => session.returnWindow(), { tag: "sp-button" });
  back.setAttribute("variant", "secondary");
  back.setAttribute("size", "s");
  header.append(back);
  const host = el(doc, "div", "exo-natural-panelwin-dock");
  // What went wrong with the last command run from this window.
  const problem = el(doc, "div", "exo-natural-panelwin-problem");
  problem.setAttribute("role", "alert");
  problem.hidden = true;
  content.append(header, host, problem);

  const execute = createRunner(exo, (message) => {
    problem.textContent = message;
    problem.hidden = message === "";
  });
  const views = new Map<string, PanelInstance>();
  const menus = new Set<() => void>();
  let definitions = panelDefinitions(exo);
  const titleOf = (id: string): string => definitions.find((entry) => entry.id === id)?.title ?? id;
  const draw = (view: PanelInstance, id: string): void => view.update(panelContent(exo, id), disabledCommands(exo));
  let syncing = false;
  let gone = false;

  class Content implements IContentRenderer {
    private readonly view = createPanelView(doc, (action: ExoAction) => execute(action.command, action.args), () => disabledCommands(exo), exo.state.ui.fileDrag);
    public readonly element = this.view.element;
    private id = "";
    public init(parameters: GroupPanelPartInitParameters): void {
      this.id = parameters.api.id;
      this.element.setAttribute("data-panel", this.id);
      views.set(this.id, this.view);
      draw(this.view, this.id);
    }
    public dispose(): void {
      views.delete(this.id);
      this.view.dispose();
    }
  }

  class Operations implements IHeaderActionsRenderer {
    public readonly element = el(doc, "div", "exo-natural-header-actions");
    private readonly menu = actionMenu(doc, "操作", "exo-natural-ops");
    private update: () => void = () => undefined;
    private off: { dispose(): void } | null = null;
    public init(parameters: unknown): void {
      const { group } = parameters as { group: { activePanel: { id: string } | undefined; model: { onDidActivePanelChange(listener: () => void): { dispose(): void } } } };
      this.element.append(this.menu.element);
      this.update = () => {
        const id = group.activePanel?.id;
        if (id === undefined) return;
        const entries: MenuEntry[] = [
          { label: "このパネルをメインに戻す", run: () => session.returnPanel(id) },
          { label: "このパネルを閉じる", run: () => session.closePanel(id) },
          { label: RETURN_WINDOW_LABEL, divider: true, run: () => session.returnWindow() }
        ];
        this.menu.set(entries);
      };
      menus.add(this.update);
      this.off = group.model.onDidActivePanelChange(() => this.update());
      queueMicrotask(this.update);
    }
    public dispose(): void {
      menus.delete(this.update);
      this.off?.dispose();
    }
  }

  const api = createDockview(host, {
    theme: { name: "natural", className: "exo-natural-theme" },
    defaultTabComponent: TAB_COMPONENT,
    disableFloatingGroups: true,
    createTabComponent: () => new NaturalTab(doc, (panelId) => session.closePanel(panelId)),
    createComponent: () => new Content(),
    createRightHeaderActionComponent: () => new Operations()
  });
  // Reordering tabs only: no second frame.
  const offOverlay = api.onWillShowOverlay((event) => { if (event.kind !== "tab" && event.kind !== "header_space") event.preventDefault(); });
  const offDrop = api.onWillDrop((event) => { if (event.kind !== "tab" && event.kind !== "header_space") event.preventDefault(); });

  const retitle = (): void => {
    const title = panelWindowTitle(api.groups.flatMap((group) => group.panels.map((panel) => titleOf(panel.id))));
    if (doc.title !== title) doc.title = title;
  };

  /** Makes the tabs what the session says. */
  function sync(): void {
    if (gone) return;
    const { panels, active } = session.state();
    syncing = true;
    try {
      definitions = panelDefinitions(exo);
      for (const panel of [...api.panels]) if (!panels.includes(panel.id)) api.removePanel(panel);
      panels.forEach((id, index) => {
        const existing = api.getPanel(id);
        const group = api.groups[0];
        if (existing === undefined) {
          api.addPanel({ id, title: titleOf(id), component: "panel", tabComponent: TAB_COMPONENT, ...(group === undefined ? {} : { position: { referenceGroup: group, index } }) });
        } else if (existing.group.panels.indexOf(existing) !== index) {
          existing.api.moveTo({ group: existing.group, index });
        }
      });
      api.getPanel(active)?.api.setActive();
      retitle();
      for (const [id, view] of views) draw(view, id);
      for (const update of menus) update();
    } finally {
      syncing = false;
    }
  }

  /** The person moved or chose a tab here. */
  function report(): void {
    if (syncing || gone) return;
    const group = api.groups[0];
    const active = group?.activePanel?.id;
    if (group === undefined || active === undefined) return;
    session.arrange(group.panels.map((panel) => panel.id), active);
    retitle();
  }
  const offActive = api.onDidActivePanelChange(report);
  const offLayout = api.onDidLayoutChange(() => queueMicrotask(report));

  const refresh = (): void => {
    if (gone) return;
    definitions = panelDefinitions(exo);
    for (const panel of api.panels) if (panel.title !== titleOf(panel.id)) panel.api.setTitle(titleOf(panel.id));
    for (const [id, view] of views) draw(view, id);
    retitle();
  };
  const offState = exo.state.ui.onDidChange(refresh);
  const offCommands = exo.commands.onDidChange(refresh);
  const offContext = exo.state.context.onDidChange(() => queueMicrotask(refresh));

  session.onDispose(() => {
    gone = true;
    offState();
    offCommands();
    offContext();
    for (const off of [offOverlay, offDrop, offActive, offLayout]) off.dispose();
    api.dispose();
  });
  session.onDidChange(sync);
  sync();
}
