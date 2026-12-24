import type { ExoAction, ExoPanelContent, ExoProtocol } from "@maginalia/exo-protocol";
import type { Region } from "./rules";
import { button, el } from "./ui";

export type PanelRegion = Exclude<Region, "center">;

/** natural's panel definition (design 3.3). Panels are redrawn from state, so another window can rebuild them (N5). */
export interface NaturalPanelDefinition {
  readonly id: string;
  readonly title: string;
  readonly defaultArea: PanelRegion;
  readonly canFloat: boolean;
  readonly canWindow: boolean;
  /** Commands shown in the context bar while this panel has the focus. */
  readonly contextActions: readonly string[];
}

const AREA: Readonly<Record<string, PanelRegion>> = {
  workspace: "left", outline: "left", library: "right", references: "right", properties: "right",
  record: "right", intake: "left", preflight: "bottom", screen: "right"
};
const CONTEXT: Readonly<Record<string, readonly string[]>> = {
  workspace: ["maginalia.project.open", "maginalia.workdesk.return"],
  library: ["maginalia.shelf.insertSelectedQuote", "maginalia.shelf.refresh", "maginalia.shelf.openReviewer"],
  references: ["maginalia.references.refresh", "maginalia.document.preflight"],
  properties: ["maginalia.renderer.showSource"],
  record: ["maginalia.writingStats.open"],
  preflight: ["maginalia.document.preflight"],
  screen: ["natural.scale.toggle", "natural.layout.reset"]
};

export function panelDefinitions(exo: ExoProtocol): NaturalPanelDefinition[] {
  return exo.state.ui.panels().map((panel) => ({
    id: panel.id,
    title: panel.title,
    defaultArea: AREA[panel.id] ?? "right",
    canFloat: true,
    canWindow: true,
    contextActions: CONTEXT[panel.id] ?? []
  }));
}

export interface PanelInstance { readonly element: HTMLElement; update(content: ExoPanelContent, disabled: ReadonlySet<string>): void; dispose(): void }

/** Draws one panel's content. Redraws only when the content changed, so focus and typed text survive. */
export function createPanelView(doc: Document, run: (action: ExoAction) => void): PanelInstance {
  const element = el(doc, "div", "exo-natural-panel");
  let signature = "";
  /** The search value last drawn, to tell what the person has typed since. */
  let drawn = "";
  /** The input with an IME composition in progress. */
  let composing: HTMLInputElement | null = null;
  let waiting: (() => void) | null = null;
  const release = (): void => {
    composing = null;
    const next = waiting;
    waiting = null;
    if (next !== null) queueMicrotask(next);
  };
  const view: PanelInstance = {
    element,
    update(content, disabled) {
      // Redrawing would cut off an IME composition: after it ends.
      if (composing !== null && composing.isConnected) { waiting = () => view.update(content, disabled); return; }
      composing = null;
      waiting = null;
      const off = [...content.actions, ...content.rows.flatMap((row) => row.action ?? [])].map((action) => disabled.has(action.command));
      const next = JSON.stringify([content, off]);
      if (next === signature) return;
      signature = next;
      const typed = element.querySelector<HTMLInputElement>("input.exo-natural-search");
      const refocus = typed !== null && doc.activeElement === typed;
      const children: HTMLElement[] = [];
      if (content.search !== undefined) {
        const search = content.search;
        const input = el(doc, "input", "exo-natural-search");
        input.type = "search";
        input.value = typed !== null && typed.value !== drawn ? typed.value : search.value;
        drawn = search.value;
        input.addEventListener("compositionstart", () => { composing = input; });
        input.addEventListener("compositionend", release);
        // compositionend does not always come when the focus is taken away.
        input.addEventListener("blur", release);
        input.placeholder = `${search.label}（Enter）`;
        input.setAttribute("aria-label", search.label);
        input.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          run({ label: search.label, command: search.command, args: { query: input.value } });
        });
        children.push(input);
      }
      if (content.message !== undefined && content.message !== "") children.push(el(doc, "p", "exo-natural-panel-message", content.message));
      if (content.rows.length > 0) {
        const list = el(doc, "ul", "exo-natural-rows");
        for (const row of content.rows) {
          const item = el(doc, "li");
          const action = row.action;
          const face = action === undefined ? el(doc, "div", "exo-natural-row") : el(doc, "button", "exo-natural-row");
          if (action !== undefined) {
            (face as HTMLButtonElement).type = "button";
            face.title = action.label;
            (face as HTMLButtonElement).disabled = disabled.has(action.command);
            face.addEventListener("click", () => run(action));
          }
          if (row.current === true) face.setAttribute("aria-current", "true");
          face.style.paddingInlineStart = `${8 + (row.depth ?? 0) * 14}px`;
          face.append(el(doc, "span", "exo-natural-row-label", row.label));
          if (row.detail !== undefined) face.append(el(doc, "span", "exo-natural-row-detail", row.detail));
          item.append(face);
          list.append(item);
        }
        children.push(list);
      }
      if (content.actions.length > 0) {
        const actions = el(doc, "div", "exo-natural-panel-actions");
        for (const action of content.actions) {
          const item = button(doc, action.label, () => run(action), { tag: "sp-button", className: "exo-natural-panel-action" });
          item.toggleAttribute("disabled", disabled.has(action.command));
          actions.append(item);
        }
        for (const item of actions.children) { item.setAttribute("variant", "secondary"); item.setAttribute("size", "s"); }
        children.push(actions);
      }
      element.replaceChildren(...children);
      if (refocus) element.querySelector<HTMLInputElement>("input.exo-natural-search")?.focus();
    },
    dispose() { element.replaceChildren(); }
  };
  return view;
}
