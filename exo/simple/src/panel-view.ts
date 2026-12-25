/**
 * Draws one of core's panels (the files, the shelf, ...) as a plain list. The search box is made once and stays, so a
 * redraw never cuts off what is being typed or an IME composition.
 */
import type { ExoAction, ExoPanelContent, ExoPanelRow } from "@maginalia/exo-protocol";
import { createFieldList } from "@maginalia/toolkit";
import { button, el, redraw } from "./dom";

export interface PanelView {
  readonly element: HTMLElement;
  update(content: ExoPanelContent, disabled: ReadonlySet<string>): void;
  focus(): void;
}

export interface PanelViewOptions {
  readonly run: (action: ExoAction) => Promise<boolean>;
  /** Shown as buttons above the list; the others go under 「ほかの操作」. Default: all of them are shown. */
  readonly primary?: (action: ExoAction) => boolean;
  /** Actions left out, because each row offers them. */
  readonly omit?: (action: ExoAction) => boolean;
  /** A button on the chosen row. */
  readonly onCurrent?: ExoAction;
}

export function createPanelView(doc: Document, options: PanelViewOptions): PanelView {
  const element = el(doc, "div", "exo-simple-panel");
  const form = el(doc, "form", "exo-simple-search");
  const input = el(doc, "input", "exo-simple-search-input");
  input.type = "search";
  const go = el(doc, "button", "exo-simple-button", "さがす");
  go.type = "submit";
  form.append(input, go);
  form.hidden = true;
  const body = el(doc, "div", "exo-simple-panel-body");
  const fields = createFieldList(doc, "exo-simple", (action) => options.run(action));
  element.append(form, fields.element, body);

  let content: ExoPanelContent = { rows: [], actions: [] };
  let disabled: ReadonlySet<string> = new Set();
  let signature = "";
  /** The search value core last had, to tell what the person has typed since. */
  let known = "";
  let openRow: string | null = null;
  let othersOpen = false;

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (content.search !== undefined) void options.run({ label: content.search.label, command: content.search.command, args: { query: input.value } });
  });

  const actionButton = (action: ExoAction, key: string, className?: string): HTMLButtonElement => {
    const made = button(doc, action.label, () => { void options.run(action); }, className);
    made.disabled = disabled.has(action.command);
    made.dataset.command = action.command;
    made.dataset.key = key;
    return made;
  };

  function drawRow(row: ExoPanelRow): HTMLElement {
    const item = el(doc, "li", "exo-simple-row");
    item.style.setProperty("--exo-simple-depth", String(row.depth ?? 0));
    const action = row.action;
    const face = action === undefined ? el(doc, "div", "exo-simple-row-face") : button(doc, "", () => { void options.run(action); }, "exo-simple-row-face");
    if (action !== undefined) (face as HTMLButtonElement).disabled = disabled.has(action.command);
    face.dataset.key = `row:${row.id}`;
    if (row.current === true) face.setAttribute("aria-current", "true");
    face.append(el(doc, "span", "exo-simple-row-label", row.label));
    if (row.detail !== undefined) face.append(el(doc, "span", "exo-simple-row-detail", row.detail));
    item.append(face);
    const menu = row.menu ?? [];
    if (menu.length > 0) {
      const more = button(doc, "操作", () => {
        const opening = openRow !== row.id;
        openRow = opening ? row.id : null;
        // The commands act on the selection.
        if (opening && row.select !== undefined) void options.run(row.select).then(draw);
        draw();
      }, "exo-simple-row-more");
      more.dataset.key = `more:${row.id}`;
      more.setAttribute("aria-expanded", String(openRow === row.id));
      more.setAttribute("aria-label", `${row.label} の操作`);
      item.append(more);
      if (openRow === row.id) {
        const list = el(doc, "div", "exo-simple-row-menu");
        list.append(...menu.map((entry, index) => actionButton(entry, `menu:${row.id}:${index}`)));
        item.append(list);
      }
    }
    if (row.current === true && options.onCurrent !== undefined) {
      item.append(actionButton(options.onCurrent, "current", "exo-simple-button exo-simple-primary exo-simple-row-use"));
    }
    return item;
  }

  function draw(): void {
    const actions = content.actions.filter((action) => options.omit?.(action) !== true && action.command !== options.onCurrent?.command);
    const next = JSON.stringify([content.message, content.rows, actions, openRow, othersOpen,
      [...actions, ...content.rows.flatMap((row) => [row.action ?? [], row.menu ?? []].flat())].map((action) => disabled.has(action.command)),
      options.onCurrent !== undefined && disabled.has(options.onCurrent.command)]);
    if (next === signature) return;
    signature = next;
    const isPrimary = options.primary ?? (() => true);
    const shown = actions.filter(isPrimary);
    const others = actions.filter((action) => !isPrimary(action));
    const children: HTMLElement[] = [];
    if (content.message !== undefined && content.message !== "") children.push(el(doc, "p", "exo-simple-message", content.message));
    if (shown.length > 0) {
      const bar = el(doc, "div", "exo-simple-actions");
      bar.append(...shown.map((action, index) => actionButton(action, `action:${index}`)));
      children.push(bar);
    }
    if (content.rows.length > 0) {
      const list = el(doc, "ul", "exo-simple-rows");
      list.append(...content.rows.map(drawRow));
      children.push(list);
    }
    if (others.length > 0) {
      const details = el(doc, "details", "exo-simple-others");
      details.open = othersOpen;
      details.addEventListener("toggle", () => { othersOpen = details.open; });
      const summary = el(doc, "summary", undefined, "ほかの操作");
      summary.dataset.key = "others";
      const bar = el(doc, "div", "exo-simple-actions");
      bar.append(...others.map((action, index) => actionButton(action, `other:${index}`)));
      details.append(summary, bar);
      children.push(details);
    }
    redraw(body, children);
  }

  return {
    element,
    update(nextContent, nextDisabled) {
      content = nextContent;
      disabled = nextDisabled;
      fields.element.hidden = (content.fields ?? []).length === 0;
      fields.update(content.fields ?? []);
      const search = content.search;
      form.hidden = search === undefined;
      if (search !== undefined) {
        input.placeholder = search.label;
        input.setAttribute("aria-label", search.label);
        if (search.value !== known) {
          // Core searched for something else; what the person is typing now is kept.
          if (doc.activeElement !== input) input.value = search.value;
          known = search.value;
        }
      }
      draw();
    },
    focus() { (form.hidden ? body.querySelector<HTMLElement>("button:not(:disabled)") : input)?.focus(); }
  };
}
