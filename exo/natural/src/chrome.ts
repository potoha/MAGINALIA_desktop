/** Header, footer and the floating context bar. Everything here calls commands; nothing is implemented here. */
import type { ExoCommandArgs, ExoProtocol } from "@maginalia/exo-protocol";
import type { NaturalDock } from "./dock";
import { INPUT_BAR_ARIA_LABEL, INPUT_BAR_LABEL, PALETTE_COMMAND_ID, paletteShortcutText } from "./input-bar";
import { MENU_NAMES, menuFor } from "./menus";
import type { PanelRegion } from "./panels";
import { actionMenu, button, el, type MenuEntry } from "./ui";

const BAR_LIMIT = 6;
const PANES: readonly (readonly [PanelRegion, string, string])[] = [
  ["left", "左ペイン", "natural.pane.toggleLeft"],
  ["right", "右ペイン", "natural.pane.toggleRight"],
  ["bottom", "下ペイン", "natural.pane.toggleBottom"]
];

export interface Chrome { readonly header: HTMLElement; readonly footer: HTMLElement; readonly contextBar: HTMLElement; bind(dock: NaturalDock): void; update(): void; dispose(): void }

export function createChrome(exo: ExoProtocol, doc: Document): Chrome {
  const run = (command: string, args?: ExoCommandArgs): void => { void exo.commands.execute(command, args); };
  let dock: NaturalDock | null = null;

  // ------------------------------------------------------------ header
  const header = el(doc, "header", "exo-natural-topbar");
  const brand = button(doc, "MAGINALIA", () => run("maginalia.workdesk.return"), { title: "MAGINALIA（Workdesk へ戻る）", className: "exo-natural-brand", tag: "button" });
  const menus = MENU_NAMES.map((name) => ({ name, menu: actionMenu(doc, name, "exo-natural-menu") }));
  const menuBar = el(doc, "nav", "exo-natural-menubar");
  menuBar.setAttribute("aria-label", "メニューバー");
  menuBar.append(...menus.map((entry) => entry.menu.element));
  const undo = button(doc, "↶", () => run("maginalia.editor.undo"), { title: "取り消し（Ctrl+Z）", className: "exo-natural-undo" });
  const redo = button(doc, "↷", () => run("maginalia.editor.redo"), { title: "やり直し（Ctrl+Y）", className: "exo-natural-redo" });
  const location = el(doc, "nav", "exo-natural-location");
  location.setAttribute("aria-label", "現在地");

  const inputBar = el(doc, "button", "exo-natural-inputbar");
  inputBar.type = "button";
  inputBar.setAttribute("aria-label", INPUT_BAR_ARIA_LABEL);
  const hint = el(doc, "kbd", "exo-natural-inputbar-shortcut");
  inputBar.append(el(doc, "span", "exo-natural-inputbar-label", INPUT_BAR_LABEL), hint);
  inputBar.addEventListener("click", () => exo.toolkit.openPalette());

  const exportMenu = actionMenu(doc, "書き出す", "exo-natural-export");
  exportMenu.set([
    { label: "PDF にする", run: () => run("maginalia.document.exportPdf") },
    { label: "Word（DOCX）にする", run: () => run("maginalia.document.exportDocx") },
    { label: "Markdown にする", run: () => run("maginalia.document.export") },
    { label: "書き出し前のチェック", divider: true, run: () => run("maginalia.document.preflight") }
  ]);
  const settings = button(doc, "設定", () => run("maginalia.settings.open"));
  header.append(brand, menuBar, undo, redo, location, inputBar, exportMenu.element, settings);

  // ------------------------------------------------------------ footer
  const footer = el(doc, "footer", "exo-natural-statusbar");
  const status = button(doc, "", () => run("maginalia.document.save"), { className: "exo-natural-status-save", tag: "button" });
  const count = button(doc, "", () => run("maginalia.manuscriptCount.open"), { className: "exo-natural-status-count", tag: "button" });
  const shelf = button(doc, "", () => dock?.show("library"), { className: "exo-natural-status-shelf", tag: "button" });
  const attention = button(doc, "", () => dock?.show("references"), { className: "exo-natural-status-attention", tag: "button" });
  const reset = button(doc, "配置を初期に戻す", () => run("natural.layout.reset"), { className: "exo-natural-status-reset", tag: "button" });
  footer.append(status, count, shelf, attention, reset);

  // ------------------------------------------------------------ context bar
  const contextBar = el(doc, "div", "exo-natural-contextbar");
  contextBar.setAttribute("role", "toolbar");
  contextBar.setAttribute("aria-label", "いまの作業の操作");
  let barSignature = "";

  function contextEntries(): { label: string; command: string; args?: ExoCommandArgs }[] {
    const panelActions = dock?.focusedPanelActions() ?? null;
    if (panelActions === null) return [...exo.state.ui.contextBar()];
    const known = new Map(exo.commands.list({ includeDisabled: true, includeInternal: true }).map((entry) => [entry.id, entry.title]));
    return panelActions.flatMap((id) => known.has(id) ? [{ label: known.get(id)!, command: id }] : []);
  }

  function updateBar(): void {
    const entries = contextEntries();
    const group = dock?.focusedDocumentGroup() ?? null;
    const box = group?.getBoundingClientRect();
    // As many buttons as the frame is wide enough for; the rest go into ほか.
    const limit = box === undefined ? BAR_LIMIT : Math.max(1, Math.min(BAR_LIMIT, Math.floor((box.width - 90) / 120)));
    const signature = JSON.stringify([limit, entries]);
    if (signature !== barSignature) {
      barSignature = signature;
      const shown = entries.slice(0, limit).map((entry) => {
        const item = button(doc, entry.label, () => run(entry.command, entry.args));
        item.setAttribute("size", "s");
        item.setAttribute("data-command", entry.command);
        return item;
      });
      if (entries.length > limit) {
        const more = actionMenu(doc, "ほか", "exo-natural-contextbar-more");
        more.set(entries.slice(limit).map((entry) => ({ label: entry.label, run: () => run(entry.command, entry.args) })));
        shown.push(more.element);
      }
      contextBar.replaceChildren(...shown);
    }
    contextBar.hidden = box === undefined || entries.length === 0;
    if (box === undefined || contextBar.hidden) return;
    contextBar.style.left = `${box.left + box.width / 2}px`;
    contextBar.style.top = `${box.top + 40}px`;
    contextBar.style.maxWidth = `${Math.max(160, box.width - 24)}px`;
  }

  // ------------------------------------------------------------ menus
  function viewMenu(): MenuEntry[] {
    if (dock === null) return [];
    const panels = dock.definitions().map((panel): MenuEntry => ({
      label: panel.title,
      checked: dock!.isOpen(panel.id),
      run: () => run(dock!.isOpen(panel.id) ? "natural.panel.close" : "natural.panel.show", { panel: panel.id })
    }));
    const panes = PANES.map(([region, label, command], index): MenuEntry => ({ label, checked: dock!.paneVisible(region), divider: index === 0, run: () => run(command) }));
    return [...panels, ...panes, { label: "配置を初期に戻す", divider: true, run: () => run("natural.layout.reset") }];
  }

  function updateMenus(): void {
    const commands = exo.commands.list({ includeDisabled: true });
    const enabled = new Set(exo.commands.list().map((entry) => entry.id));
    for (const { name, menu } of menus) {
      const entries: MenuEntry[] = name === "表示" ? viewMenu() : [];
      commands
        .filter((entry) => menuFor(entry.category) === name)
        .sort((left, right) => (left.category ?? "").localeCompare(right.category ?? ""))
        .forEach((entry, index, all) => entries.push({
          label: entry.title,
          disabled: !enabled.has(entry.id),
          divider: index === 0 ? entries.length > 0 : all[index - 1]!.category !== entry.category,
          run: () => run(entry.id)
        }));
      menu.set(entries);
    }
  }

  let lastLocation = "";
  function update(): void {
    const snapshot = exo.state.ui.snapshot();
    undo.toggleAttribute("disabled", !snapshot.canUndo);
    redo.toggleAttribute("disabled", !snapshot.canRedo);
    hint.textContent = paletteShortcutText(exo.commands.keybindingFor(PALETTE_COMMAND_ID));
    const steps = JSON.stringify(snapshot.location);
    if (steps !== lastLocation) {
      lastLocation = steps;
      location.replaceChildren(...snapshot.location.map((step) => {
        const action = step.action;
        return action === undefined
          ? el(doc, "span", "exo-natural-location-step", step.label)
          : button(doc, step.label, () => run(action.command, action.args), { className: "exo-natural-location-step", tag: "button" });
      }));
    }
    status.textContent = snapshot.saveStatus;
    count.textContent = snapshot.manuscriptCount ?? "";
    count.hidden = snapshot.manuscriptCount === undefined;
    shelf.textContent = `本棚: ${snapshot.shelfName}`;
    attention.textContent = `確認が要る: ${snapshot.attentionCount} 件`;
    updateMenus();
    updateBar();
  }

  const offCommands = exo.commands.onDidChange(update);
  const offContext = exo.state.context.onDidChange(() => queueMicrotask(update));
  const view = doc.defaultView;
  const reposition = (): void => updateBar();
  view?.addEventListener("resize", reposition);
  let offDock: () => void = () => undefined;

  return {
    header, footer, contextBar,
    bind(next) {
      dock = next;
      offDock = next.onDidChange(update);
      update();
    },
    update,
    dispose() {
      offCommands();
      offContext();
      offDock();
      view?.removeEventListener("resize", reposition);
    }
  };
}
