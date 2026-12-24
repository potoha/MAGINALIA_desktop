/** Header, footer and the floating context bar. Everything here calls commands; nothing is implemented here. */
import type { ExoCommandArgs, ExoProtocol } from "@maginalia/exo-protocol";
import type { NaturalDock } from "./dock";
import type { LayoutController } from "./layout/controller";
import { INPUT_BAR_ARIA_LABEL, INPUT_BAR_LABEL, PALETTE_COMMAND_ID, paletteShortcutText } from "./input-bar";
import {
  MENU_NAMES,
  createRunner,
  disabledCommands,
  functionGroups,
  plainMessage,
  wordsForCommand,
  wordsForSaveState,
  type FunctionGroup,
  type Run
} from "@maginalia/toolkit";
import { iconElement, iconForCommand, iconForGroup, iconForView } from "./icons";
import type { PanelRegion } from "./panels";
import { actionMenu, button, el, type MenuEntry } from "./ui";

const BAR_LIMIT = 6;
const PANES: readonly (readonly [PanelRegion, string, string])[] = [
  ["left", "左ペイン", "natural.pane.toggleLeft"],
  ["right", "右ペイン", "natural.pane.toggleRight"],
  ["bottom", "下ペイン", "natural.pane.toggleBottom"]
];

export interface Chrome { readonly header: HTMLElement; readonly footer: HTMLElement; readonly contextBar: HTMLElement; readonly execute: Run; notify(message: string, action?: { readonly label: string; readonly run: () => void }): void; bind(dock: NaturalDock, layouts: LayoutController): void; update(): void; dispose(): void }

export function createChrome(exo: ExoProtocol, doc: Document): Chrome {
  // What went wrong with the last command; empty (and hidden) after one that worked.
  const problem = el(doc, "span", "exo-natural-status-problem");
  problem.setAttribute("role", "alert");
  problem.hidden = true;
  const execute = createRunner(exo, (message) => {
    problem.textContent = message;
    problem.title = message;
    problem.hidden = message === "";
  });
  const run = (command: string, args?: ExoCommandArgs): void => { void execute(command, args); };
  let dock: NaturalDock | null = null;
  let layouts: LayoutController | null = null;

  // ------------------------------------------------------------ header
  const header = el(doc, "header", "exo-natural-topbar");
  const brand = button(doc, "MAGINALIA", () => run("maginalia.workdesk.return"), { title: "MAGINALIA（Research Table に戻る）", className: "exo-natural-brand", tag: "button" });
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
  function updateExportMenu(disabled: ReadonlySet<string>): void {
    exportMenu.set(([
      ["PDF にする", "maginalia.document.exportPdf"],
      ["Word（DOCX）にする", "maginalia.document.exportDocx"],
      ["Markdown にする", "maginalia.document.export"],
      ["書き出し前のチェック", "maginalia.document.preflight"],
      ["書き出しの設定…", "maginalia.export.openSettings"]
    ] as const).map(([label, command], index) => ({ label, divider: index >= 3, disabled: disabled.has(command), run: () => run(command) })));
  }
  const settings = button(doc, "設定", () => run("maginalia.settings.open"));
  header.append(brand, menuBar, undo, redo, location, inputBar, exportMenu.element, settings);

  // ------------------------------------------------------------ footer
  const footer = el(doc, "footer", "exo-natural-statusbar");
  const status = button(doc, "", () => run("maginalia.document.save"), { className: "exo-natural-status-save", tag: "button" });
  // Core counts and writes the words; the parts are redrawn only when they change, so a press is never lost.
  const count = el(doc, "span", "exo-natural-status-count");
  let countSignature = "[]";
  const shelf = button(doc, "", () => dock?.show("library"), { className: "exo-natural-status-shelf", tag: "button" });
  const attention = button(doc, "", () => dock?.show("references"), { className: "exo-natural-status-attention", tag: "button" });
  const reset = button(doc, "配置を初期に戻す", () => run("natural.layout.reset"), { className: "exo-natural-status-reset", tag: "button" });
  // What natural itself has to say once (a layout that could not be read); stays until pressed.
  const hideNotice = (): void => { notice.hidden = true; noticeAction.hidden = true; };
  let runNoticeAction: () => void = () => undefined;
  const notice = button(doc, "", hideNotice, { className: "exo-natural-status-notice", tag: "button" });
  const noticeAction = button(doc, "", () => { hideNotice(); runNoticeAction(); }, { className: "exo-natural-status-notice-action", tag: "button" });
  noticeAction.hidden = true;
  notice.setAttribute("aria-live", "polite");
  notice.hidden = true;
  // The last problem or result core reported beside its own lists.
  const report = el(doc, "span", "exo-natural-status-report");
  report.setAttribute("role", "status");
  report.hidden = true;
  footer.append(status, count, shelf, attention, problem, report, notice, noticeAction, reset);

  // ------------------------------------------------------------ context bar
  const contextBar = el(doc, "div", "exo-natural-contextbar");
  contextBar.setAttribute("role", "toolbar");
  contextBar.setAttribute("aria-label", "いまの作業の操作");
  let barSignature = "";

  function contextEntries(): { label: string; command: string; args?: ExoCommandArgs; disabled: boolean }[] {
    const disabled = disabledCommands(exo);
    const panelActions = dock?.focusedPanelActions() ?? null;
    if (panelActions === null) return exo.state.ui.contextBar().map((entry) => ({ ...entry, disabled: disabled.has(entry.command) }));
    const known = new Map(exo.commands.list({ includeDisabled: true, includeInternal: true }).map((entry) => [entry.id, wordsForCommand(entry.id, entry.title)]));
    return panelActions.flatMap((id) => known.has(id) ? [{ label: known.get(id)!, command: id, disabled: disabled.has(id) }] : []);
  }

  // The dock lays itself out after the window's resize event, so the frame itself is watched.
  const View = doc.defaultView?.ResizeObserver;
  const frameObserver = View === undefined ? null : new View(() => updateBar());
  let observed: Element | null = null;

  function updateBar(): void {
    const entries = contextEntries();
    const group = dock?.focusedDocumentGroup() ?? null;
    if (group !== observed) {
      observed = group;
      frameObserver?.disconnect();
      if (group !== null) frameObserver?.observe(group);
    }
    const box = group?.getBoundingClientRect();
    // As many buttons as the frame is wide enough for; the rest go into ほか.
    const limit = box === undefined ? BAR_LIMIT : Math.max(1, Math.min(BAR_LIMIT, Math.floor((box.width - 90) / 120)));
    const signature = JSON.stringify([limit, entries]);
    if (signature !== barSignature) {
      barSignature = signature;
      const shown = entries.slice(0, limit).map((entry) => {
        const item = button(doc, entry.label, () => run(entry.command, entry.args));
        const icon = iconForCommand(entry.command);
        if (icon !== undefined) {
          const picture = iconElement(doc, icon);
          picture.setAttribute("slot", "icon");
          item.append(picture);
        }
        item.setAttribute("size", "s");
        item.setAttribute("data-command", entry.command);
        item.toggleAttribute("disabled", entry.disabled);
        return item;
      });
      if (entries.length > limit) {
        const more = actionMenu(doc, "ほか", "exo-natural-contextbar-more");
        more.set(entries.slice(limit).map((entry) => ({ label: entry.label, disabled: entry.disabled, run: () => run(entry.command, entry.args) })));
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
  const icon = (name: string | undefined): { icon?: string } => (name === undefined ? {} : { icon: name });
  const commandEntries = (group: FunctionGroup): MenuEntry[] => group.entries.map((entry) => ({
    label: entry.title, disabled: entry.disabled, command: entry.id, ...icon(iconForCommand(entry.id)), run: () => run(entry.id)
  }));
  function viewMenu(): MenuEntry[] {
    if (dock === null) return [];
    const panels = dock.definitions().map((panel): MenuEntry => ({
      label: panel.title,
      ...icon(iconForView(panel.id)),
      checked: dock!.isOpen(panel.id),
      run: () => run(dock!.isOpen(panel.id) ? "natural.panel.close" : "natural.panel.show", { panel: panel.id })
    }));
    const panes = PANES.map(([region, label, command], index): MenuEntry => ({ label, checked: dock!.paneVisible(region), divider: index === 0, run: () => run(command) }));
    const children: MenuEntry[] = [
      ...(layouts?.list() ?? []).map((entry, index, all): MenuEntry => ({
        label: entry.name, checked: entry.current, divider: index > 0 && all[index - 1]!.bundled && !entry.bundled,
        run: () => run("natural.layout.switch", { layout: entry.name })
      })),
      { label: "今の配置を保存…", divider: true, command: "natural.layout.save", run: () => run("natural.layout.save") },
      { label: "今の配置を既定にする", command: "natural.layout.makeDefault", run: () => run("natural.layout.makeDefault") },
      { label: "JSON で書き出す…", command: "natural.layout.export", run: () => run("natural.layout.export") },
      { label: "JSON から読み込む…", command: "natural.layout.import", run: () => run("natural.layout.import") },
      { label: "配置を管理…", command: "natural.layout.manage", run: () => run("natural.layout.manage") },
      { label: "配置を元に戻す", divider: true, command: "natural.layout.undo", run: () => run("natural.layout.undo") },
      { label: "配置を初期に戻す", command: "natural.layout.reset", run: () => run("natural.layout.reset") }
    ];
    return [...panels, ...panes, { label: "配置", ...icon(iconForGroup("配置")), divider: true, children }];
  }

  function updateMenus(): void {
    const groups = functionGroups(exo, wordsForCommand);
    for (const { name, menu } of menus) {
      const entries: MenuEntry[] = name === "表示" ? viewMenu() : [];
      // The layout commands are together under 配置. A menu shows its first group directly, the others to the side.
      groups.filter((group) => group.menu === name && group.group !== "配置").forEach((group, index) => {
        const inner = commandEntries(group);
        const added: MenuEntry[] = entries.length === 0 ? inner : [{ label: group.group, ...icon(iconForGroup(group.group)), children: inner }];
        if (index <= 1 && entries.length > 0) added[0] = { ...added[0]!, divider: true };
        entries.push(...added);
      });
      menu.set(entries);
    }
  }

  let lastLocation = "";
  function update(): void {
    const snapshot = exo.state.ui.snapshot();
    const disabled = disabledCommands(exo);
    undo.toggleAttribute("disabled", !snapshot.canUndo || disabled.has("maginalia.editor.undo"));
    redo.toggleAttribute("disabled", !snapshot.canRedo || disabled.has("maginalia.editor.redo"));
    for (const [element, command] of [[brand, "maginalia.workdesk.return"], [settings, "maginalia.settings.open"]] as const) {
      element.toggleAttribute("disabled", disabled.has(command));
    }
    // Not `disabled`: the save state (and a save error) must stay readable.
    status.setAttribute("aria-disabled", String(disabled.has("maginalia.document.save")));
    updateExportMenu(disabled);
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
    snapshot.location.forEach((step, index) => location.children[index]?.toggleAttribute("disabled", step.action !== undefined && disabled.has(step.action.command)));
    status.textContent = wordsForSaveState(snapshot.saveStatus);
    const parts = snapshot.manuscriptCountParts ?? [];
    const signature = JSON.stringify(parts);
    if (signature !== countSignature) {
      countSignature = signature;
      const focused = [...count.children].indexOf(doc.activeElement!);
      count.replaceChildren(...parts.map((part) => {
        const item = button(doc, part.label, () => run(part.action.command, part.action.args), { ...(part.title === undefined ? {} : { title: part.title }), tag: "button" });
        item.setAttribute("data-command", part.action.command);
        item.toggleAttribute("data-dim", part.dim === true);
        return item;
      }));
      (count.children[focused] as HTMLElement | undefined)?.focus();
    }
    count.hidden = parts.length === 0;
    shelf.textContent = `本棚: ${snapshot.shelfName}`;
    report.textContent = plainMessage(snapshot.notice ?? "");
    report.title = report.textContent;
    report.hidden = (snapshot.notice ?? "") === "";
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
  let offLayouts: () => void = () => undefined;

  return {
    header, footer, contextBar, execute,
    notify(message, action) {
      notice.textContent = `${message}（押すと消えます）`;
      notice.title = message;
      notice.hidden = false;
      runNoticeAction = action?.run ?? (() => undefined);
      noticeAction.textContent = action?.label ?? "";
      noticeAction.hidden = action === undefined;
    },
    bind(next, nextLayouts) {
      dock = next;
      layouts = nextLayouts;
      offDock = next.onDidChange(update);
      offLayouts = nextLayouts.onDidChange(update);
      update();
    },
    update,
    dispose() {
      offCommands();
      offContext();
      offDock();
      offLayouts();
      view?.removeEventListener("resize", reposition);
      frameObserver?.disconnect();
    }
  };
}
