import type { ExoAction, ExoFileDrag, ExoPanelContent, ExoPanelRow, ExoProtocol } from "@maginalia/exo-protocol";
import type { Region } from "./rules";
import { createFieldList, functionGroups, wordsForCommand, type FunctionGroup } from "@maginalia/toolkit";
import { createFileTree } from "./file-tree";
import { iconElement, iconForCommand, iconForGroup } from "./icons";
import { el, popupMenu } from "./ui";

export type PanelRegion = Exclude<Region, "center">;

/** natural's panel definition (design 3.3). Panels are redrawn from state, so another window can rebuild them (N5). */
export interface NaturalPanelDefinition {
  readonly id: string;
  readonly title: string;
  readonly defaultArea: PanelRegion;
  readonly canFloat: boolean;
  readonly canWindow: boolean;
  /** The panel's own commands, first in its 操作 menu. */
  readonly contextActions: readonly string[];
}

const AREA: Readonly<Record<string, PanelRegion>> = {
  workspace: "left", outline: "left", library: "right", references: "right", properties: "right",
  record: "right", intake: "left", preflight: "bottom", export: "right", noteFormat: "right", screen: "right", search: "left", history: "right", historyTree: "right", functions: "left"
};
/** Shown as a row of pictures at the top of the panel, each named by its tooltip; the panel's other actions keep their words. */
const PICTURE_ROW: ReadonlySet<string> = new Set([
  "maginalia.explorer.newBody", "maginalia.explorer.newMemo", "maginalia.explorer.newFolder", "maginalia.explorer.rename", "maginalia.explorer.delete",
  "maginalia.workdesk.createProject", "maginalia.workdesk.registerProject"
]);
const CONTEXT: Readonly<Record<string, readonly string[]>> = {
  workspace: ["maginalia.explorer.newBody", "maginalia.explorer.newMemo", "maginalia.explorer.newFolder", "maginalia.explorer.rename", "maginalia.explorer.delete", "maginalia.explorer.insertSyncedBlock", "maginalia.referenceView.open", "maginalia.project.open", "maginalia.workdesk.return"],
  search: ["maginalia.project.insertExcerpt"],
  history: ["maginalia.documentHistory.open", "maginalia.repository.history.record", "maginalia.repository.history.openCopy", "maginalia.repository.history.refresh"],
  library: ["maginalia.shelf.insertSelectedQuote", "maginalia.shelf.refresh", "maginalia.shelf.openReviewer"],
  references: ["maginalia.references.refresh", "maginalia.document.preflight"],
  properties: ["maginalia.renderer.showSource"],
  record: ["maginalia.writingStats.open"],
  preflight: ["maginalia.document.preflight"],
  export: ["maginalia.renderer.showPrintView", "maginalia.document.exportPdf", "maginalia.document.exportDocx", "maginalia.exportPreset.open"],
  noteFormat: ["maginalia.renderer.showPrintView"],
  screen: ["natural.scale.toggle", "natural.layout.reset"]
};

/** natural's own panel: every function by menu and group (the way to anything with the mouse alone). */
export const FUNCTIONS_PANEL_ID = "functions";
export const FUNCTIONS_PANEL_TITLE = "機能の一覧";

/** What a panel shows: core's content, or the groups of natural's own list. */
export interface PanelViewContent extends ExoPanelContent { readonly groups?: readonly FunctionGroup[] }

export function panelContent(exo: ExoProtocol, id: string): PanelViewContent {
  if (id !== FUNCTIONS_PANEL_ID) return exo.state.ui.panel(id);
  return { message: "押すと、その機能を使います。薄いものは、文書を開くなどすると使えます。", rows: [], actions: [], groups: functionGroups(exo, wordsForCommand) };
}

export function panelDefinitions(exo: ExoProtocol): NaturalPanelDefinition[] {
  return [...exo.state.ui.panels(), { id: FUNCTIONS_PANEL_ID, title: FUNCTIONS_PANEL_TITLE }].map((panel) => ({
    id: panel.id,
    title: panel.title,
    defaultArea: AREA[panel.id] ?? "right",
    canFloat: true,
    canWindow: true,
    contextActions: CONTEXT[panel.id] ?? []
  }));
}

const withIcon = (icon: string | undefined): { icon?: string } => (icon === undefined ? {} : { icon });

export interface PanelInstance { readonly element: HTMLElement; update(content: PanelViewContent, disabled: ReadonlySet<string>): void; dispose(): void }

/** Draws one panel's content. Redraws only when the content changed, so focus and typed text survive. */
export function createPanelView(doc: Document, runAction: (action: ExoAction) => unknown, disabledNow: () => ReadonlySet<string> = () => new Set(), drag?: ExoFileDrag): PanelInstance {
  const element = el(doc, "div", "exo-natural-panel");
  /** The file tree takes names in its list. */
  const run = (action: ExoAction): unknown => runAction(action.asksName === true ? { ...action, args: { ...action.args, inline: "true" } } : action);
  const tree = createFileTree(doc, { run, drag, openMenu });
  /** Updates itself, so a changed value does not redraw the panel. */
  const fields = createFieldList(doc, "exo-natural", run);
  let signature = "";
  /** Groups the person has opened, kept over redraws. */
  const openGroups = new Set<string>();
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
  function drawGroup(group: FunctionGroup): HTMLElement {
    const key = `${group.menu}/${group.group}`;
    const details = el(doc, "details", "exo-natural-functions");
    details.open = openGroups.has(key);
    details.addEventListener("toggle", () => { if (details.open) openGroups.add(key); else openGroups.delete(key); });
    const summary = el(doc, "summary", "exo-natural-functions-group");
    const groupIcon = iconForGroup(group.group);
    summary.append(...(groupIcon === undefined ? [] : [iconElement(doc, groupIcon)]), el(doc, "span", undefined, `${group.menu}・${group.group}`));
    const list = el(doc, "ul", "exo-natural-rows");
    for (const entry of group.entries) {
      const item = el(doc, "li");
      const face = el(doc, "button", "exo-natural-row exo-natural-function");
      face.type = "button";
      face.disabled = entry.disabled;
      face.setAttribute("data-function", entry.id);
      const icon = iconForCommand(entry.id);
      if (icon !== undefined) face.append(iconElement(doc, icon));
      face.append(el(doc, "span", undefined, entry.title));
      face.addEventListener("click", () => run({ label: entry.title, command: entry.id }));
      item.append(face);
      list.append(item);
    }
    details.append(summary, list);
    return details;
  }
  function openMenu(row: ExoPanelRow, x: number, y: number): void {
    const host = element.closest<HTMLElement>(".exo-natural-sp-theme");
    if (host === null) return;
    void (async () => {
      // The commands act on the selection, and which of them can run depends on it.
      if (row.select !== undefined) await run(row.select);
      const now = disabledNow();
      popupMenu(doc, host, x, y, `${row.file?.name ?? row.label}の操作`, (row.menu ?? []).map((entry) => ({
        label: entry.label, disabled: now.has(entry.command), ...withIcon(iconForCommand(entry.command)), command: entry.command, run: () => { void run(entry); }
      })));
    })();
  }
  function drawActions(actions: readonly ExoAction[], disabled: ReadonlySet<string>, pictures: boolean): HTMLElement {
    const box = el(doc, "div", pictures ? "exo-natural-panel-pictures" : "exo-natural-panel-actions");
    for (const action of actions) {
      const item = el(doc, "button", pictures ? "exo-natural-tool" : "exo-natural-panel-action");
      item.type = "button";
      item.disabled = disabled.has(action.command);
      item.dataset.command = action.command;
      const icon = iconForCommand(action.command);
      if (icon !== undefined) item.append(iconElement(doc, icon));
      if (pictures) { item.title = action.label; item.setAttribute("aria-label", action.label); }
      else item.append(el(doc, "span", undefined, action.label));
      item.addEventListener("click", () => run(action));
      box.append(item);
    }
    return box;
  }
  const view: PanelInstance = {
    element,
    update(content, disabled) {
      // Redrawing would cut off an IME composition: after it ends.
      if (composing !== null && composing.isConnected) { waiting = () => view.update(content, disabled); return; }
      composing = null;
      waiting = null;
      // The name ends with a command, which changes the content and comes back here.
      if (tree.typing(content.tree)) return;
      const off = [...content.actions, ...content.rows.flatMap((row) => [row.action ?? [], row.menu ?? []].flat())].map((action) => disabled.has(action.command));
      fields.update(content.fields ?? []);
      const next = JSON.stringify([{ ...content, fields: content.fields?.map((field) => field.id) }, off]);
      if (next === signature) return;
      signature = next;
      const typed = element.querySelector<HTMLInputElement>("input.exo-natural-search");
      const refocus = typed !== null && doc.activeElement === typed;
      const children: HTMLElement[] = [];
      const giveFocusBack = tree.keepFocus();
      const drawnTree = content.tree === undefined ? null : tree.draw(content.tree, content.rows, disabled);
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
      if (drawnTree !== null) children.push(...drawnTree.list);
      else if (content.rows.length > 0) {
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
          const menu = row.menu;
          if (menu !== undefined && menu.length > 0) {
            face.setAttribute("aria-haspopup", "menu");
            (face as HTMLElement).addEventListener("contextmenu", (event) => {
              event.preventDefault();
              event.stopPropagation();
              openMenu(row, event.clientX, event.clientY);
            });
          }
          face.style.paddingInlineStart = `${8 + (row.depth ?? 0) * 14}px`;
          face.append(el(doc, "span", "exo-natural-row-label", row.label));
          if (row.detail !== undefined) face.append(el(doc, "span", "exo-natural-row-detail", row.detail));
          item.append(face);
          list.append(item);
        }
        children.push(list);
      }
      if ((content.fields ?? []).length > 0) children.push(fields.element);
      const focusedFunction = doc.activeElement?.closest?.("[data-function]")?.getAttribute("data-function") ?? null;
      for (const group of content.groups ?? []) children.push(drawGroup(group));
      const pictures = content.actions.filter((action) => PICTURE_ROW.has(action.command));
      const worded = content.actions.filter((action) => !PICTURE_ROW.has(action.command));
      if (pictures.length > 0) children.unshift(drawActions(pictures, disabled, true));
      if (worded.length > 0) children.push(drawActions(worded, disabled, false));
      if (drawnTree !== null) children.unshift(drawnTree.place);
      element.replaceChildren(...children);
      giveFocusBack();
      if (refocus) element.querySelector<HTMLInputElement>("input.exo-natural-search")?.focus();
      if (focusedFunction !== null) element.querySelector<HTMLElement>(`[data-function="${focusedFunction}"]`)?.focus();
    },
    dispose() { element.replaceChildren(); }
  };
  return view;
}
