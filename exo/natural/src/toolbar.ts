/**
 * Draws the context bar floating at the top of the document being edited (NTB-01, NTB-02). While writing it holds the
 * toolbar, the same buttons in the same places; on a quotation or an image, or while a panel has the focus, what can be
 * done there.
 */
import type { ExoCommandArgs, ExoProtocol } from "@maginalia/exo-protocol";
import { disabledCommands, wordsForCommand } from "@maginalia/toolkit";
import { iconElement, iconForCommand } from "./icons";
import { openTableWindow } from "./table-window";
import { MORE_ENTRIES, TOOL_GROUPS, barMode, overflowFrom, type BarMode, type ToolEntry, type ToolItem } from "./toolbar-items";
import { el, popupMenu, type MenuEntry } from "./ui";

interface Tool { readonly item: ToolItem; readonly element: HTMLElement; readonly buttons: readonly HTMLButtonElement[] }

/** What the bar asks the dock. */
export interface BarPlace {
  /** The focused panel's own commands, or null while a document has the focus. */
  focusedPanelActions(): readonly string[] | null;
  focusedDocumentGroup(): HTMLElement | null;
}
export interface Toolbar { readonly element: HTMLElement; update(): void; dispose(): void }

export function createToolbar(exo: ExoProtocol, doc: Document, execute: (command: string, args?: ExoCommandArgs) => unknown, place: () => BarPlace | null): Toolbar {
  const element = el(doc, "div", "exo-natural-toolbar");
  element.setAttribute("role", "toolbar");
  element.hidden = true;
  let disabled: ReadonlySet<string> = new Set();
  let mode: BarMode = "writing";
  let hiddenFrom = Number.POSITIVE_INFINITY;
  let closeWindow: () => void = () => undefined;

  const host = (): HTMLElement => element.closest<HTMLElement>(".exo-natural-sp-theme") ?? doc.body;
  const toManuscript = (): void => doc.querySelector<HTMLElement>("[data-exo-editor-host] .cm-content")?.focus({ preventScroll: true });
  /** The caret goes back first, so what is typed next goes into the manuscript and a dialog returns there too. */
  const run = (command: string, args?: ExoCommandArgs): void => { if (mode !== "panel") toManuscript(); void execute(command, args); };
  const menuEntry = (entry: ToolEntry): MenuEntry => ({
    label: entry.label, command: entry.command, disabled: disabled.has(entry.command), run: () => run(entry.command), ...(entry.icon === "" ? {} : { icon: entry.icon })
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

  const draw = (item: ToolItem, divider: boolean, worded: boolean): Tool => {
    const box = el(doc, "span", "exo-natural-tool-box");
    const list = (anchor: HTMLElement): void => drop(anchor, item.label, item.menu!.map(menuEntry));
    const press = item.table === true ? openTable : item.command === undefined ? list : () => run(item.command!);
    const main = button(item.label, press, item.command);
    if (item.icon !== "") main.append(iconElement(doc, item.icon));
    if (worded) {
      main.setAttribute("data-worded", "");
      main.append(el(doc, "span", undefined, item.label));
    }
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
    box.toggleAttribute("data-divider", divider);
    return { item, element: box, buttons };
  };

  const writing = TOOL_GROUPS.flatMap((group, groupIndex) => group.map((item, index) => draw(item, index === 0 && groupIndex > 0, false)));
  let tools: readonly Tool[] = writing;
  let signature = "";

  const more = button("ほか", (anchor) => drop(anchor, "ほか", [
    ...(mode === "writing" ? MORE_ENTRIES.map(menuEntry) : []),
    ...tools.slice(hiddenFrom).flatMap(({ item }, index): MenuEntry[] => {
      const first = index === 0 && mode === "writing" ? { divider: true } : {};
      if (item.table === true) return [{ label: item.label, icon: item.icon, disabled: disabled.has(item.command!), run: () => openTable(anchor), ...first }];
      if (item.menu !== undefined) return [{ label: item.label, icon: item.icon, children: item.menu.map(menuEntry), ...first }];
      return [{ ...menuEntry({ label: item.label, command: item.command!, icon: item.icon }), ...first }];
    })
  ]));
  more.append(iconElement(doc, "more"));
  more.classList.add("exo-natural-toolbar-more");

  // One stop for Tab; the arrows go from button to button.
  const stops = (): HTMLButtonElement[] => [...tools.filter((tool) => !tool.element.hidden).flatMap((tool) => tool.buttons), ...(more.hidden ? [] : [more])];
  function setStop(target: HTMLButtonElement): void {
    for (const stop of [...tools.flatMap((tool) => tool.buttons), more]) stop.tabIndex = stop === target ? 0 : -1;
  }
  element.addEventListener("focusin", (event) => {
    const stop = (event.target as HTMLElement).closest<HTMLButtonElement>(".exo-natural-tool");
    if (stop !== null) setStop(stop);
  });
  element.addEventListener("keydown", (event) => {
    const list = stops();
    const at = list.indexOf(doc.activeElement as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    list[(to + list.length) % list.length]!.focus();
  });

  /** Over the top of the frame, in its middle; what the frame is too narrow for goes behind ほか. */
  function fit(): void {
    if (element.hidden || observed === null) return;
    const frame = observed.getBoundingClientRect();
    const content = observed.querySelector<HTMLElement>(".dv-content-container")?.getBoundingClientRect() ?? frame;
    if (frame.width === 0) return;
    for (const tool of tools) tool.element.hidden = false;
    more.hidden = false;
    const style = doc.defaultView!.getComputedStyle(element);
    const sides = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce((sum, value) => sum + Number.parseFloat(value), 0);
    const room = frame.width - 16 - sides;
    const widths = tools.map((tool) => tool.element.getBoundingClientRect().width);
    more.hidden = mode !== "writing" && overflowFrom(widths, room) >= tools.length;
    hiddenFrom = more.hidden ? tools.length : overflowFrom(widths, room - more.offsetWidth);
    tools.forEach((tool, index) => { tool.element.hidden = index >= hiddenFrom; });
    if (!stops().some((stop) => stop.tabIndex === 0)) setStop(stops()[0]!);
    element.style.left = `${frame.left + (frame.width - element.offsetWidth) / 2}px`;
    element.style.top = `${content.top + 6}px`;
  }
  // The dock lays itself out after the window's resize event, so the frame itself is watched.
  let observed: HTMLElement | null = null;
  const Observer = doc.defaultView?.ResizeObserver;
  const observer = Observer === undefined ? null : new Observer(fit);

  /** What stands on the bar now, and whether anything does. */
  function choose(): boolean {
    const panel = place()?.focusedPanelActions() ?? null;
    const usable = panel !== null || exo.state.ui.contextBar().length > 0;
    mode = barMode(panel !== null, exo.state.context.snapshot());
    let items: ToolItem[] = [];
    if (mode === "panel") {
      const titles = new Map(exo.commands.list({ includeDisabled: true, includeInternal: true }).map((entry) => [entry.id, wordsForCommand(entry.id, entry.title)]));
      items = (panel ?? []).flatMap((command) => titles.has(command) ? [{ label: titles.get(command)!, command, icon: iconForCommand(command) ?? "" }] : []);
    } else if (mode !== "writing") {
      items = exo.state.ui.contextMenu().map(({ label, command }) => ({ label: wordsForCommand(command, label), command, icon: iconForCommand(command) ?? "" }));
    }
    const next = JSON.stringify([mode, items]);
    if (next !== signature) {
      signature = next;
      closeWindow();
      tools = mode === "writing" ? writing : items.map((item) => draw(item, false, true));
      element.setAttribute("aria-label", { writing: "原稿の書式と挿入", quotation: "引用の操作", image: "画像の操作", panel: "パネルの操作" }[mode]);
      element.setAttribute("data-mode", mode);
      element.replaceChildren(...tools.map((tool) => tool.element), more);
    }
    return usable && tools.length > 0;
  }

  return {
    element,
    update() {
      disabled = disabledCommands(exo);
      const shown = choose();
      for (const { item, buttons } of tools) {
        const usable = (item.menu ?? []).some((entry) => !disabled.has(entry.command));
        buttons[0]!.setAttribute("aria-disabled", String(item.command === undefined ? !usable : disabled.has(item.command)));
        buttons[1]?.setAttribute("aria-disabled", String(!usable));
      }
      const group = place()?.focusedDocumentGroup() ?? null;
      if (group !== observed) {
        observed = group;
        observer?.disconnect();
        if (group !== null) observer?.observe(group);
      }
      element.hidden = !shown || group === null;
      if (element.hidden) closeWindow();
      fit();
    },
    dispose() { observer?.disconnect(); closeWindow(); }
  };
}
