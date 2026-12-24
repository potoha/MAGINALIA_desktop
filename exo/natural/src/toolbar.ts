/** Draws the manuscript toolbar: one fixed row under the header, the same buttons in the same places (NTB-01, NTB-02). */
import type { ExoCommandArgs, ExoProtocol } from "@maginalia/exo-protocol";
import { disabledCommands } from "@maginalia/toolkit";
import { iconElement } from "./icons";
import { openTableWindow } from "./table-window";
import { MORE_ENTRIES, TOOL_GROUPS, overflowFrom, type ToolEntry, type ToolItem } from "./toolbar-items";
import { el, popupMenu, type MenuEntry } from "./ui";

interface Tool { readonly item: ToolItem; readonly element: HTMLElement; readonly buttons: readonly HTMLButtonElement[]; readonly divider: boolean }

export interface Toolbar { readonly element: HTMLElement; update(): void; dispose(): void }

export function createToolbar(exo: ExoProtocol, doc: Document, execute: (command: string, args?: ExoCommandArgs) => unknown): Toolbar {
  const element = el(doc, "div", "exo-natural-toolbar");
  element.setAttribute("role", "toolbar");
  element.setAttribute("aria-label", "原稿の書式と挿入");
  let disabled: ReadonlySet<string> = new Set();
  let reading = false;
  let hiddenFrom = Number.POSITIVE_INFINITY;
  let closeWindow: () => void = () => undefined;

  const host = (): HTMLElement => element.closest<HTMLElement>(".exo-natural-sp-theme") ?? doc.body;
  const toManuscript = (): void => doc.querySelector<HTMLElement>("[data-exo-editor-host] .cm-content")?.focus({ preventScroll: true });
  /** The caret goes back first, so what is typed next goes into the manuscript and a dialog returns there too. */
  const run = (command: string, args?: ExoCommandArgs): void => { toManuscript(); void execute(command, args); };
  const off = (command: string, anywhere: boolean): boolean => disabled.has(command) || (reading && !anywhere);
  const menuEntry = (entry: ToolEntry, anywhere: boolean): MenuEntry => ({
    label: entry.label, icon: entry.icon, command: entry.command, disabled: off(entry.command, anywhere), run: () => run(entry.command)
  });
  const named = (label: string, command?: string): string => {
    const key = command === undefined ? null : exo.commands.keybindingFor(command);
    return key === null || key === "" ? label : `${label}（${key}）`;
  };

  function button(label: string, press: (button: HTMLButtonElement) => void, command?: string): HTMLButtonElement {
    const made = el(doc, "button", "exo-natural-tool");
    made.type = "button";
    made.tabIndex = -1;
    made.title = named(label, command);
    made.setAttribute("aria-label", made.title);
    // The caret and the selection stay in the manuscript while the mouse presses.
    made.addEventListener("mousedown", (event) => event.preventDefault());
    made.addEventListener("click", () => { if (made.getAttribute("aria-disabled") !== "true") press(made); });
    return made;
  }
  function drop(anchor: HTMLElement, label: string, entries: readonly MenuEntry[]): void {
    const at = anchor.getBoundingClientRect();
    popupMenu(doc, host(), at.left, at.bottom + 4, label, entries);
  }
  const openTable = (anchor: HTMLElement): void => {
    closeWindow();
    closeWindow = openTableWindow(doc, host(), anchor, ({ columns, rows }) => run("maginalia.editor.insertTable", { columns: String(columns), rows: String(rows) }), toManuscript);
  };

  const tools: Tool[] = TOOL_GROUPS.flatMap((group, groupIndex) => group.map((item, index): Tool => {
    const box = el(doc, "span", "exo-natural-tool-box");
    const list = (anchor: HTMLElement): void => drop(anchor, item.label, item.menu!.map((entry) => menuEntry(entry, item.anywhere === true)));
    const press = item.table === true ? openTable : item.command === undefined ? list : () => run(item.command!);
    const main = button(item.label, press, item.command);
    main.append(iconElement(doc, item.icon));
    if (item.command !== undefined) main.setAttribute("data-command", item.command);
    const buttons = [main];
    if (item.menu !== undefined || item.table === true) {
      const caret = el(doc, "span", "exo-natural-tool-caret", "▾");
      caret.setAttribute("aria-hidden", "true");
      if (item.command === undefined || item.table === true) {
        main.setAttribute("aria-haspopup", item.table === true ? "dialog" : "menu");
        main.append(caret);
        main.setAttribute("data-wide", "");
      } else {
        const more = button(`${item.label.replace(/（.*$/u, "")}の一覧`, list);
        more.setAttribute("aria-haspopup", "menu");
        more.setAttribute("data-narrow", "");
        more.append(caret);
        buttons.push(more);
      }
    }
    box.append(...buttons);
    const divider = index === 0 && groupIndex > 0;
    box.toggleAttribute("data-divider", divider);
    return { item, element: box, buttons, divider };
  }));

  const more = button("ほか", (anchor) => drop(anchor, "ほか", [
    ...MORE_ENTRIES.map((entry) => menuEntry(entry, false)),
    ...tools.slice(hiddenFrom).flatMap(({ item }, index): MenuEntry[] => {
      const anywhere = item.anywhere === true;
      const first = index === 0 ? { divider: true } : {};
      if (item.table === true) return [{ label: item.label, icon: item.icon, disabled: off(item.command!, anywhere), run: () => openTable(anchor), ...first }];
      if (item.menu !== undefined) return [{ label: item.label, icon: item.icon, children: item.menu.map((entry) => menuEntry(entry, anywhere)), ...first }];
      return [{ ...menuEntry({ label: item.label, command: item.command!, icon: item.icon }, anywhere), ...first }];
    })
  ]));
  more.append(iconElement(doc, "more"));
  more.classList.add("exo-natural-toolbar-more");
  element.append(...tools.map((tool) => tool.element), more);

  // One stop for Tab; the arrows go from button to button.
  const stops = (): HTMLButtonElement[] => [...tools.filter((tool) => !tool.element.hidden).flatMap((tool) => tool.buttons), more];
  function setStop(target: HTMLButtonElement): void {
    for (const stop of [...tools.flatMap((tool) => tool.buttons), more]) stop.tabIndex = stop === target ? 0 : -1;
  }
  setStop(tools[0]!.buttons[0]!);
  element.addEventListener("focusin", (event) => { if ((event.target as HTMLElement).matches(".exo-natural-tool")) setStop(event.target as HTMLButtonElement); });
  element.addEventListener("keydown", (event) => {
    const list = stops();
    const at = list.indexOf(doc.activeElement as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    list[(to + list.length) % list.length]!.focus();
  });

  function fit(): void {
    for (const tool of tools) tool.element.hidden = false;
    const style = doc.defaultView!.getComputedStyle(element);
    const room = element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight) - more.offsetWidth;
    if (element.clientWidth === 0) return;
    hiddenFrom = overflowFrom(tools.map((tool) => tool.element.getBoundingClientRect().width), room);
    tools.forEach((tool, index) => { tool.element.hidden = index >= hiddenFrom; });
    if (!stops().some((stop) => stop.tabIndex === 0)) setStop(stops()[0]!);
  }
  const Observer = doc.defaultView?.ResizeObserver;
  const observer = Observer === undefined ? null : new Observer(fit);
  observer?.observe(element);

  return {
    element,
    update() {
      disabled = disabledCommands(exo);
      // Core has nothing to offer for editing while a read-only view or the settings cover the manuscript.
      reading = exo.state.ui.contextBar().length === 0;
      for (const { item, buttons } of tools) {
        const anywhere = item.anywhere === true;
        const usable = (item.menu ?? []).some((entry) => !off(entry.command, anywhere));
        buttons[0]!.setAttribute("aria-disabled", String(item.command === undefined ? !usable : off(item.command, anywhere)));
        buttons[1]?.setAttribute("aria-disabled", String(!usable));
      }
    },
    dispose() { observer?.disconnect(); closeWindow(); }
  };
}
