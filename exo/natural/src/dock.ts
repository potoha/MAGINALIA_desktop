/** The dock: documents in the middle, panels in the left, right and bottom panes or floating (design 1.5). */
import {
  createDockview,
  type DockviewApi,
  type DockviewGroupPanel,
  type DockviewWillShowOverlayLocationEvent,
  type GroupPanelPartInitParameters,
  type IContentRenderer,
  type IDockviewPanel,
  type IHeaderActionsRenderer,
  type SerializedDockview
} from "dockview-core";
import type { ExoAction, ExoDisposer, ExoProtocol } from "@maginalia/exo-protocol";
import { EMPTY_DOCUMENT_ID, documentIdOf, isDocumentId, resolveDocumentPanel } from "./documents";
import { clampLayout, dropMissingPanels, fillDocuments, paneRegions, paneShares, type MissingPanel } from "./layout/adjust";
import { BUNDLED_LAYOUTS, bundledDock } from "./layout/bundled";
import { isDocumentSlot, sanitizeDock } from "./layout/format";
import { DOCUMENT_COMPONENT as DOCUMENT, PANEL_COMPONENT as PANEL, type DockLayout } from "./layout/types";
import { createPanelView, panelContent, panelDefinitions, type NaturalPanelDefinition, type PanelInstance, type PanelRegion } from "./panels";
import type { Destination, PaneSection } from "./windows/return-place";
import { iconForCommand } from "./icons";
import { MAX_SIDE_SECTIONS, canDrop, firstLeaf, maxBottomHeight, regionOf, splitTree, type Box, type DropPosition, type Region, type SplitTree, type Verdict } from "./rules";
import { disabledCommands, wordsForCommand, type Run } from "@maginalia/toolkit";
import type { DockForWindows, PanelWindowsController } from "./windows/panel-windows";
import { NaturalTab, TAB_COMPONENT } from "./tab";
import { actionMenu, el, popupMenu, type MenuEntry } from "./ui";

const DOCK_THEME = { name: "natural", className: "exo-natural-theme" } as const;
const SIZE: Readonly<Record<PanelRegion, number>> = { left: 280, right: 320, bottom: 150 };

export const VIEW_BUTTONS = [
  { mode: "source", glyph: "</>", name: "ソースコード", command: "maginalia.renderer.showSource" },
  { mode: "edit", glyph: "✎", name: "エディタ", command: "maginalia.renderer.showEdit" },
  { mode: "preview", glyph: "▤", name: "組版ビュー", command: "maginalia.renderer.showExportPreview" }
] as const;

export interface NaturalDock {
  readonly api: DockviewApi;
  definitions(): readonly NaturalPanelDefinition[];
  isOpen(id: string): boolean;
  regionOfPanel(id: string): Region | "float" | "window" | null;
  /** Lets panels live in windows of their own; returns what the windows need from the dock. */
  attachWindows(windows: PanelWindowsController): DockForWindows;
  /** The panel commands act on: the last one that had the focus. */
  targetPanel(): string | null;
  /** The focused panel's own commands, or null while a document has the focus. */
  focusedPanelActions(): readonly string[] | null;
  focusedDocumentGroup(): HTMLElement | null;
  show(id: string): void;
  close(id: string): void;
  float(id: string): void;
  dock(id: string): void;
  moveTo(id: string, region: PanelRegion): void;
  combineWith(id: string, otherPanelId: string | null): void;
  frames(exceptPanelId: string): readonly { readonly label: string; readonly panelId: string | null }[];
  split(direction: "right" | "below"): void;
  togglePane(region: PanelRegion): void;
  paneVisible(region: PanelRegion): boolean;
  reset(): void;
  /** The current arrangement in the portable form (no documents, focus or names), or null when unreadable. */
  capture(): DockLayout | null;
  /** Restores an arrangement: missing panels are skipped and the pane limits applied. Throws when dockview fails. */
  apply(layout: DockLayout): { readonly missing: readonly MissingPanel[] };
  sync(): void;
  dispose(): void;
  readonly onDidChange: (listener: () => void) => ExoDisposer;
}

export function createNaturalDock(exo: ExoProtocol, doc: Document, host: HTMLElement, overlay: HTMLElement, execute: Run): NaturalDock {
  const run = (command: string, args?: Record<string, string>): void => { void execute(command, args); };
  const runAction = (action: ExoAction): void => run(action.command, action.args);
  const drawPanel = (view: PanelInstance, id: string): void => view.update(panelContent(exo, id), disabledCommands(exo));
  const listeners = new Set<() => void>();
  const changed = (): void => { for (const listener of listeners) listener(); };

  // The one editor: core moves it here, natural moves this element into whichever document frame has the focus.
  const editorHost = el(doc, "div", "exo-natural-editor-host");
  editorHost.setAttribute("data-exo-editor-host", "");
  let release: ExoDisposer | null = null;

  const documentBodies = new Map<string, HTMLElement>();
  const panelViews = new Map<string, PanelInstance>();
  const headerUpdates = new Set<() => void>();
  let definitions = panelDefinitions(exo);
  let focusedDocument = EMPTY_DOCUMENT_ID;
  let lastPanel: string | null = null;
  let panelFocused = false;
  let syncing = false;
  const hidden = new Set<PanelRegion>();
  let bottomLimit = 0;
  let limited: DockviewGroupPanel | null = null;
  let windows: PanelWindowsController | null = null;

  const definition = (id: string): NaturalPanelDefinition | undefined => definitions.find((entry) => entry.id === id);

  class DocumentContent implements IContentRenderer {
    public readonly element = el(doc, "div", "exo-natural-document");
    private id = "";
    public init(parameters: GroupPanelPartInitParameters): void {
      this.id = parameters.api.id;
      this.element.setAttribute("data-document-panel", this.id);
      documentBodies.set(this.id, this.element);
      this.element.addEventListener("pointerdown", () => { if (parameters.api.id !== focusedDocument) parameters.api.setActive(); });
    }
    public dispose(): void {
      if (this.element.contains(editorHost)) editorHost.remove();
      documentBodies.delete(this.id);
    }
  }
  class PanelContent implements IContentRenderer {
    private readonly view = createPanelView(doc, (action) => execute(action.command, action.args), () => disabledCommands(exo), exo.state.ui.fileDrag);
    public readonly element = this.view.element;
    private id = "";
    public init(parameters: GroupPanelPartInitParameters): void {
      this.id = parameters.api.id;
      this.element.setAttribute("data-panel", this.id);
      panelViews.set(this.id, this.view);
      drawPanel(this.view, this.id);
    }
    public dispose(): void {
      panelViews.delete(this.id);
      this.view.dispose();
    }
  }

  const groupHasDocuments = (group: DockviewGroupPanel): boolean => group.panels.some((panel) => isDocumentId(panel.id));

  /** 操作 ▾ on a panel frame, or the three view buttons on a document frame. */
  class HeaderActions implements IHeaderActionsRenderer {
    public readonly element = el(doc, "div", "exo-natural-header-actions");
    private update: () => void = () => undefined;
    private off: { dispose(): void } | null = null;
    public init(parameters: { api: unknown; group?: unknown }): void {
      const group = (parameters as unknown as { group: DockviewGroupPanel }).group;
      const menu = actionMenu(doc, "操作", "exo-natural-ops");
      const views = doc.createElement("sp-action-group");
      views.setAttribute("selects", "single");
      views.setAttribute("compact", "");
      views.setAttribute("size", "s");
      views.setAttribute("label", "表示の切り替え");
      const buttons = VIEW_BUTTONS.map((view) => {
        const item = doc.createElement("sp-action-button");
        item.setAttribute("value", view.mode);
        item.setAttribute("title", view.name);
        item.setAttribute("aria-label", view.name);
        item.textContent = view.glyph;
        item.addEventListener("click", () => {
          const panel = group.activePanel;
          panel?.api.setActive();
          // Core's typeset view is showExportPreview where it exists, the flow preview until then.
          const command = view.mode === "preview" && !exo.commands.list({ includeDisabled: true }).some((entry) => entry.id === view.command)
            ? "maginalia.renderer.showPreview" : view.command;
          run(command);
        });
        return item;
      });
      views.append(...buttons);
      this.update = () => {
        const panel = group.activePanel;
        if (panel === undefined) return;
        if (isDocumentId(panel.id)) {
          if (!this.element.contains(views)) this.element.replaceChildren(views);
          const mode = exo.state.ui.snapshot().viewMode;
          const selected = mode === "print" ? "preview" : mode;
          const disabled = disabledCommands(exo);
          for (const [index, item] of buttons.entries()) {
            item.toggleAttribute("selected", item.getAttribute("value") === selected);
            item.toggleAttribute("disabled", disabled.has(VIEW_BUTTONS[index]!.command));
          }
        } else {
          if (!this.element.contains(menu.element)) this.element.replaceChildren(menu.element);
          menu.set(operations(panel.id));
        }
      };
      headerUpdates.add(this.update);
      this.off = group.model.onDidActivePanelChange(() => this.update());
      queueMicrotask(this.update);
    }
    public dispose(): void {
      headerUpdates.delete(this.update);
      this.off?.dispose();
    }
  }

  function windowEntries(id: string): MenuEntry[] {
    if (windows === null || definition(id)?.canWindow !== true) return [];
    const open = (label: string, args: Record<string, string>): MenuEntry => ({ label, run: () => run("natural.panel.openInWindow", { panel: id, ...args }) });
    return (api.getPanel(id)?.group.panels.length ?? 0) > 1
      ? [open("別のウィンドウで開く（このパネルだけ）", {}), open("別のウィンドウで開く（枠ごと）", { whole: "frame" })]
      : [open("別のウィンドウで開く", {})];
  }

  function operations(id: string): MenuEntry[] {
    const region = regionOfPanel(id);
    const move = (target: PanelRegion, label: string): MenuEntry =>
      ({ label, disabled: region === target, run: () => run(`natural.panel.move${target === "left" ? "Left" : target === "right" ? "Right" : "Bottom"}`, { panel: id }) });
    // What the panel itself can do comes first (the bar over the manuscript has it only while the panel is focused), then where it stands.
    const titles = new Map(exo.commands.list({ includeDisabled: true }).map((entry) => [entry.id, wordsForCommand(entry.id, entry.title)]));
    const off = disabledCommands(exo);
    const own = (definition(id)?.contextActions ?? []).flatMap((command): MenuEntry[] => {
      const label = titles.get(command);
      const icon = iconForCommand(command);
      return label === undefined ? [] : [{ label, command, disabled: off.has(command), ...(icon === undefined ? {} : { icon }), run: () => run(command) }];
    });
    return [
      ...own,
      { divider: own.length > 0, ...(region === "float"
        ? { label: "ペインに戻す", run: () => run("natural.panel.dock", { panel: id }) }
        : { label: "浮かせる", run: () => run("natural.panel.float", { panel: id }) }) },
      ...windowEntries(id),
      move("right", "右ペインへ移す"),
      move("left", "左ペインへ移す"),
      move("bottom", "下ペインへ移す"),
      ...frames(id).map((frame, index) => ({
        label: `まとめる: ${frame.label}`,
        divider: index === 0,
        run: () => run("natural.panel.combineWith", { panel: id, with: frame.panelId ?? "new" })
      })),
      { label: "このパネルを閉じる", divider: true, run: () => run("natural.panel.close", { panel: id }) },
      { label: "配置を初期に戻す", run: () => run("natural.layout.reset") }
    ];
  }

  // Unique across restarts: dockview's own counter starts again, and would reuse a vanished return frame's id.
  const groupPrefix = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let groupNumber = 0;

  const api = createDockview(host, {
    groupIdGenerator: () => `${groupPrefix}-${(groupNumber += 1)}`,
    theme: DOCK_THEME,
    defaultTabComponent: TAB_COMPONENT,
    createTabComponent: () => new NaturalTab(doc, (panelId) => {
      if (!isDocumentId(panelId)) { close(panelId); return; }
      if (panelId === EMPTY_DOCUMENT_ID) return;
      // A second view of the same document just goes away; the last one closes the document (with core's safeguard).
      const same = api.panels.filter((panel) => isDocumentId(panel.id) && documentIdOf(panel.id) === documentIdOf(panelId));
      const panel = api.getPanel(panelId);
      if (same.length > 1 && panel !== undefined) { api.removePanel(panel); reselectDocument(); return; }
      void execute("maginalia.document.activate", { documentId: documentIdOf(panelId) })
        .then((activated) => { if (activated) run("maginalia.document.closeView"); });
    }),
    createComponent: ({ name }) => {
      if (name === DOCUMENT) return new DocumentContent();
      if (name === PANEL) return new PanelContent();
      throw new Error(`natural: unknown panel component "${name}"`);
    },
    createRightHeaderActionComponent: () => new HeaderActions()
  });

  // ------------------------------------------------------------ where frames are

  const boxOf = (group: DockviewGroupPanel): Box => group.element.getBoundingClientRect();
  function centerBox(): Box {
    const boxes = api.groups.filter(groupHasDocuments).map(boxOf);
    return {
      left: Math.min(...boxes.map((box) => box.left)), top: Math.min(...boxes.map((box) => box.top)),
      right: Math.max(...boxes.map((box) => box.right)), bottom: Math.max(...boxes.map((box) => box.bottom))
    };
  }
  function regionOfGroup(group: DockviewGroupPanel): Region | "float" {
    if (group.api.location.type === "floating") return "float";
    // A hidden frame sits at offset 0, so its position says nothing: it is where it was when hidden.
    const stored = group.element.dataset.naturalHidden as PanelRegion | undefined;
    if (stored !== undefined) return stored;
    return groupHasDocuments(group) ? "center" : regionOf(boxOf(group), centerBox());
  }
  function regionOfPanel(id: string): Region | "float" | "window" | null {
    const panel = api.getPanel(id);
    if (panel === undefined) return windows?.has(id) === true ? "window" : null;
    return regionOfGroup(panel.group);
  }
  const groupsIn = (region: PanelRegion): DockviewGroupPanel[] => api.groups
    .filter((group) => group.panels.length > 0 && regionOfGroup(group) === region)
    .sort((left, right) => boxOf(left).top - boxOf(right).top);

  // ------------------------------------------------------------ drop rules

  function verdictFor(event: Pick<DockviewWillShowOverlayLocationEvent, "getData" | "group" | "position" | "kind">): Verdict {
    const data = event.getData();
    if (data === undefined) return { ok: true };
    const source = api.groups.find((group) => group.id === data.groupId);
    const moving: readonly IDockviewPanel[] = data.panelId === null
      ? source?.panels ?? []
      : api.panels.filter((panel) => panel.id === data.panelId);
    const kind = moving.some((panel) => isDocumentId(panel.id)) ? "document" : "panel";
    const group = event.kind === "edge" ? undefined : event.group;
    const region = group === undefined ? null : regionOfGroup(group);
    const occupied = new Set<Region>(api.groups.filter((entry) => entry.panels.length > 0).map(regionOfGroup).filter((entry): entry is Region => entry !== "float"));
    let sections = 0;
    if (region === "left" || region === "right") {
      sections = groupsIn(region).length;
      // Moving a whole frame within the pane does not add a section.
      if (source !== undefined && source !== group && groupsIn(region).includes(source) && moving.length === source.panels.length) sections -= 1;
    }
    return canDrop({
      kind,
      target: region === null ? { type: "edge" } : { type: "group", region, tabStrip: event.kind === "tab" || event.kind === "header_space" },
      position: event.position as DropPosition,
      sections,
      occupied
    });
  }

  const hint = el(doc, "div", "exo-natural-drop-hint");
  hint.setAttribute("role", "status");
  hint.hidden = true;
  overlay.append(hint);
  const hideHint = (): void => { hint.hidden = true; };
  for (const type of ["dragend", "drop", "pointerup"]) doc.addEventListener(type, hideHint, true);

  const offOverlay = api.onWillShowOverlay((event) => {
    const verdict = verdictFor(event);
    let text: string;
    if (!verdict.ok) {
      event.preventDefault();
      text = verdict.message;
    } else {
      const title = event.kind === "edge" ? undefined : event.group?.activePanel?.title;
      text = title !== undefined && (event.position === "center" || event.kind !== "content")
        ? `ここで離すと『${title}』の枠にタブとしてまとめます（Esc で取りやめ）`
        : "ここで離すと、この場所に並べます（Esc で取りやめ）";
    }
    const pointer = event.nativeEvent;
    hint.textContent = text;
    hint.hidden = false;
    hint.style.left = `${Math.max(8, Math.min(pointer.clientX + 16, doc.defaultView!.innerWidth - 340))}px`;
    hint.style.top = `${Math.min(pointer.clientY + 16, doc.defaultView!.innerHeight - 60)}px`;
  });
  const offDrop = api.onWillDrop((event) => { if (!verdictFor(event).ok) event.preventDefault(); hideHint(); });

  // ------------------------------------------------------------ documents

  function activateDocument(panelId: string): void {
    if (!isDocumentSlot(panelId)) run("maginalia.document.activate", { documentId: documentIdOf(panelId) });
  }

  /** Puts the focus back on an existing document frame after one was removed. */
  function reselectDocument(): void {
    focusedDocument = resolveDocumentPanel(api.panels.map((panel) => panel.id), focusedDocument) ?? focusedDocument;
    api.getPanel(focusedDocument)?.api.setActive();
    activateDocument(focusedDocument);
    panelFocused = false;
    placeEditor();
    changed();
  }

  const firstDocumentGroup = (): DockviewGroupPanel | undefined => api.getPanel(focusedDocument)?.group ?? api.groups.find(groupHasDocuments);

  function addDocument(id: string, title: string): void {
    const group = firstDocumentGroup();
    api.addPanel({
      id, title, component: DOCUMENT, tabComponent: TAB_COMPONENT,
      ...(group === undefined ? {} : { position: { referenceGroup: group } })
    });
  }

  /** Puts the editor in the focused document frame and a read-only copy of the text in the others on screen. */
  function placeEditor(): void {
    for (const [panelId, body] of documentBodies) {
      if (panelId === focusedDocument) {
        if (!body.contains(editorHost)) {
          body.replaceChildren(editorHost);
          doc.defaultView?.dispatchEvent(new Event("resize"));
        }
        release ??= exo.toolkit.mountEditor(editorHost);
      } else if (body.contains(editorHost)) {
        // Moved below by the focused frame.
      } else {
        const text = exo.state.ui.documentText(documentIdOf(panelId)) ?? "";
        const shown = body.querySelector("pre");
        if (shown === null || shown.textContent !== text) {
          const copy = el(doc, "pre", "exo-natural-document-copy", text);
          copy.title = "ここを押すと、この原稿を編集します";
          body.replaceChildren(copy);
        }
      }
    }
  }

  function syncDocuments(): void {
    const tabs = exo.state.ui.snapshot().documents;
    const wanted = new Set(tabs.map((tab) => tab.id));
    // Frames a layout kept empty (a split with nothing open yet) become further views of the active document.
    const shown = tabs.find((tab) => tab.active) ?? tabs[0];
    if (shown !== undefined) {
      for (const slot of api.panels.filter((panel) => isDocumentSlot(panel.id) && panel.id !== EMPTY_DOCUMENT_ID)) {
        let number = 2;
        while (api.getPanel(`doc:${shown.id}~${number}`) !== undefined) number += 1;
        const id = api.getPanel(`doc:${shown.id}`) === undefined ? `doc:${shown.id}` : `doc:${shown.id}~${number}`;
        api.addPanel({ id, title: shown.title, component: DOCUMENT, tabComponent: TAB_COMPONENT, position: { referenceGroup: slot.group } });
        api.removePanel(slot);
      }
    }
    for (const tab of tabs) {
      const existing = api.panels.filter((panel) => isDocumentId(panel.id) && documentIdOf(panel.id) === tab.id);
      const title = tab.dirty ? `${tab.title} ●` : tab.title;
      if (existing.length === 0) addDocument(`doc:${tab.id}`, title);
      for (const panel of existing) if (panel.title !== title) panel.api.setTitle(title);
    }
    if (tabs.length === 0 && api.getPanel(EMPTY_DOCUMENT_ID) === undefined) addDocument(EMPTY_DOCUMENT_ID, "原稿");
    const active = tabs.find((tab) => tab.active);
    // Remove what was closed only after the new frames exist, so the document area never disappears.
    let removed = false;
    for (const panel of [...api.panels]) {
      if (!isDocumentId(panel.id)) continue;
      const stale = isDocumentSlot(panel.id) ? tabs.length > 0 : !wanted.has(documentIdOf(panel.id));
      if (stale) { api.removePanel(panel); removed = true; }
    }
    focusedDocument = resolveDocumentPanel(api.panels.map((panel) => panel.id), focusedDocument, active?.id) ?? focusedDocument;
    const focused = api.getPanel(focusedDocument);
    if (focused !== undefined && (removed || focused.group.activePanel !== focused)) {
      const previous = api.activePanel;
      focused.api.setActive();
      // After a removal the focus stays on the document: dockview may have handed it to a side panel by itself.
      if (!removed && previous !== undefined && !isDocumentId(previous.id)) previous.api.setActive();
    }
  }

  const offActive = api.onDidActivePanelChange((event) => {
    const panel = (event as unknown as { panel?: IDockviewPanel }).panel ?? (event as unknown as IDockviewPanel | undefined);
    if (panel === undefined || panel.id === undefined) return;
    panelFocused = !isDocumentId(panel.id);
    if (panelFocused) lastPanel = panel.id;
    else if (!syncing) {
      // The frame that already holds the editor gets the focus when core focuses the editor, also while it is still
      // opening another document: activating it again would take that document's place.
      if (panel.id !== focusedDocument) {
        focusedDocument = panel.id;
        activateDocument(panel.id);
      }
      placeEditor();
    }
    changed();
  });

  // ------------------------------------------------------------ panel moves

  function addPanelTo(id: string, position: Parameters<DockviewApi["addPanel"]>[0]["position"], region: PanelRegion): void {
    const entry = definition(id);
    if (entry === undefined) return;
    api.addPanel({
      id, title: entry.title, component: PANEL, tabComponent: TAB_COMPONENT,
      ...(position === undefined ? {} : { position }),
      ...(region === "bottom" ? { initialHeight: SIZE.bottom } : { initialWidth: SIZE[region] })
    });
  }

  /** Adds a panel to a pane, making the pane where it was in the initial layout if there is none. */
  function placeInRegion(id: string, region: PanelRegion): void {
    const existing = groupsIn(region);
    if (existing.length > 0) addPanelTo(id, { referenceGroup: existing[existing.length - 1]! }, region);
    // Side panes are full-height columns at the outer edges, not beside one of several document frames.
    else if (region !== "bottom") addPanelTo(id, { direction: region }, region);
    else addBottomPane(id);
  }

  /** The bottom pane goes under all the document frames: put it under one, then split the others again beside it. */
  function addBottomPane(id: string): void {
    const groups = api.groups.filter((group) => group.api.location.type === "grid" && groupHasDocuments(group));
    const tree = splitTree(groups.map((group) => ({ id: group.id, box: boxOf(group) })));
    const groupOf = (node: SplitTree): DockviewGroupPanel => groups.find((group) => group.id === firstLeaf(node))!;
    const rebuild = (node: SplitTree): void => {
      if ("leaf" in node) return;
      for (let index = 1; index < node.children.length; index += 1) {
        groupOf(node.children[index]!).api.moveTo({ group: groupOf(node.children[index - 1]!), position: node.direction === "right" ? "right" : "bottom" });
      }
      node.children.forEach(rebuild);
    };
    // Splitting again hands the freed space to the outer panes, so remember the sizes and put them back.
    const sides = (["left", "right"] as const).map((region) => {
      const group = hidden.has(region) ? undefined : groupsIn(region)[0];
      return { group, width: group?.api.width ?? 0 };
    });
    const frameSizes = [...groups]
      .sort((a, b) => boxOf(a).left - boxOf(b).left || boxOf(a).top - boxOf(b).top)
      .map((group) => ({ group, width: group.api.width, height: group.api.height }));
    const area = centerBox();
    const areaHeight = area.bottom - area.top;
    const wasSyncing = syncing;
    syncing = true;
    try {
      addPanelTo(id, { referenceGroup: groupOf(tree), direction: "below" }, "bottom");
      rebuild(tree);
      const bottom = api.getPanel(id)?.group;
      bottom?.api.setSize({ height: SIZE.bottom });
      for (const { group, width } of sides) group?.api.setSize({ width });
      // The bottom pane takes its height from the documents: share the rest out as before.
      const share = Math.max(0, areaHeight - (bottom?.api.height ?? 0)) / areaHeight;
      for (const { group, width, height } of frameSizes) group.api.setSize({ width, height: Math.round(height * share) });
    } finally {
      syncing = wasSyncing;
    }
    placeEditor();
    doc.defaultView?.dispatchEvent(new Event("resize"));
  }

  /** Shows the pane a panel is in, if that pane is hidden. */
  function reveal(id: string): void {
    const region = regionOfPanel(id);
    if (region !== null && region !== "float" && region !== "center" && region !== "window" && hidden.has(region)) togglePane(region);
  }

  function show(id: string): void {
    const entry = definition(id);
    if (entry === undefined) return;
    if (windows?.has(id) === true) { windows.focus(id); return; }
    if (api.getPanel(id) === undefined) placeInRegion(id, entry.defaultArea);
    const panel = api.getPanel(id);
    if (panel === undefined) return;
    reveal(id);
    panel.api.setActive();
    panel.view.content.element.querySelector<HTMLElement>("input, button, sp-button")?.focus();
  }

  function close(id: string): void {
    if (windows?.take(id) === true) return;
    const panel = api.getPanel(id);
    if (panel === undefined || isDocumentId(id)) return;
    api.removePanel(panel);
    if (lastPanel === id) lastPanel = null;
    changed();
  }

  function moveTo(id: string, region: PanelRegion): void {
    const entry = definition(id);
    if (entry !== undefined) windows?.take(id);
    if (entry === undefined || regionOfPanel(id) === region) return;
    const panel = api.getPanel(id);
    if (panel !== undefined) api.removePanel(panel);
    placeInRegion(id, region);
    reveal(id);
    api.getPanel(id)?.api.setActive();
    changed();
  }

  function float(id: string): void {
    const entry = definition(id);
    if (entry !== undefined && windows?.take(id) === true) placeInRegion(id, entry.defaultArea);
    reveal(id);
    const panel = api.getPanel(id);
    if (panel === undefined || isDocumentId(id) || panel.group.api.location.type === "floating") return;
    const box = host.getBoundingClientRect();
    api.addFloatingGroup(panel, { width: 320, height: 300, x: Math.max(16, box.width / 2 - 160), y: 60 });
    panel.api.setActive();
    changed();
  }

  function dock(id: string): void {
    const entry = definition(id);
    if (regionOfPanel(id) === "window") windows?.returnPanel(id);
    else if (entry !== undefined && regionOfPanel(id) === "float") moveTo(id, entry.defaultArea);
  }

  function frames(exceptPanelId: string): readonly { label: string; panelId: string | null }[] {
    const own = api.getPanel(exceptPanelId)?.group;
    const others = api.groups
      .filter((group) => group !== own && group.panels.length > 0 && !groupHasDocuments(group))
      .map((group) => ({ label: `『${group.activePanel?.title ?? ""}』の枠`, panelId: group.activePanel?.id ?? null }));
    return [...others, { label: "新しい枠を作る", panelId: null }];
  }

  function combineWith(id: string, otherPanelId: string | null): void {
    const entry = definition(id);
    if (entry !== undefined && windows?.take(id) === true) placeInRegion(id, entry.defaultArea);
    const panel = api.getPanel(id);
    if (panel === undefined) return;
    if (otherPanelId === null) {
      // A new frame: a new section of the same side pane while there is room, otherwise floating.
      const region = regionOfGroup(panel.group);
      if (panel.group.panels.length < 2 || (region !== "left" && region !== "right") || groupsIn(region).length >= MAX_SIDE_SECTIONS) {
        float(id);
        return;
      }
      const below = groupsIn(region).at(-1)!;
      api.removePanel(panel);
      addPanelTo(id, { referenceGroup: below, direction: "below" }, region);
    } else {
      const other = api.getPanel(otherPanelId);
      if (other === undefined || other.group === panel.group) return;
      api.removePanel(panel);
      addPanelTo(id, { referenceGroup: other.group }, definition(id)?.defaultArea ?? "right");
    }
    reveal(id);
    api.getPanel(id)?.api.setActive();
    changed();
  }

  function split(direction: "right" | "below"): void {
    const panel = api.getPanel(focusedDocument);
    if (panel === undefined || panel.id === EMPTY_DOCUMENT_ID) return;
    const group = panel.group;
    if (group.panels.length > 1) {
      panel.api.moveTo({ group, position: direction === "below" ? "bottom" : "right" });
    } else {
      let number = 2;
      while (api.getPanel(`doc:${documentIdOf(panel.id)}~${number}`) !== undefined) number += 1;
      api.addPanel({
        id: `doc:${documentIdOf(panel.id)}~${number}`, title: panel.title ?? "原稿", component: DOCUMENT, tabComponent: TAB_COMPONENT,
        position: { referenceGroup: group, direction }, inactive: true
      });
    }
    placeEditor();
    changed();
  }

  function togglePane(region: PanelRegion): void {
    if (hidden.has(region)) {
      hidden.delete(region);
      for (const group of api.groups) if (group.element.dataset.naturalHidden === region) {
        delete group.element.dataset.naturalHidden;
        group.api.setVisible(true);
      }
    } else {
      const groups = groupsIn(region);
      if (groups.length === 0) return;
      hidden.add(region);
      for (const group of groups) {
        group.element.dataset.naturalHidden = region;
        group.api.setVisible(false);
      }
    }
    changed();
  }

  // ------------------------------------------------------------ panel windows

  function paneOfGroup(group: DockviewGroupPanel): PaneSection | null {
    const region = regionOfGroup(group);
    if (region === "center" || groupHasDocuments(group)) return null;
    if (region === "float" || region === "bottom") return { name: region, section: 0 };
    return { name: region, section: Math.max(0, groupsIn(region).indexOf(group)) };
  }
  const panelGroup = (id: string): DockviewGroupPanel | undefined =>
    api.groups.find((group) => group.id === id && group.panels.length > 0 && !groupHasDocuments(group));
  const showPane = (region: Region | "float"): void => {
    if (region !== "float" && region !== "center" && hidden.has(region)) togglePane(region);
  };

  /** Makes the frame the first returned panel goes into. */
  function placeFirst(id: string, to: Destination): void {
    const fallback = definition(id)!.defaultArea;
    if (to.kind === "tab") {
      const group = panelGroup(to.frame)!;
      showPane(regionOfGroup(group));
      addPanelTo(id, { referenceGroup: group, index: Math.min(to.index, group.panels.length) }, fallback);
    } else if (to.kind === "section") {
      showPane(to.pane);
      const sections = groupsIn(to.pane);
      if (sections.length === 0) placeInRegion(id, to.pane);
      else addPanelTo(id, { referenceGroup: sections[Math.max(0, to.at - 1)]!, direction: to.at === 0 ? "above" : "below" }, to.pane);
    } else if (to.kind === "float") {
      placeInRegion(id, fallback);
      float(id);
    } else {
      const region = to.kind === "bottom" ? "bottom" : fallback;
      showPane(region);
      placeInRegion(id, region);
    }
  }

  const forWindows: DockForWindows = {
    definitions: () => definitions,
    docked: (id) => api.getPanel(id) !== undefined,
    frameOf(id) {
      const panel = api.getPanel(id);
      if (panel === undefined) return null;
      const { group } = panel;
      const panels = group.panels.map((entry) => entry.id);
      return { frame: group.id, panels, index: panels.indexOf(id), active: group.activePanel?.id ?? id, pane: paneOfGroup(group) };
    },
    paneOfFrame(frame) {
      const group = panelGroup(frame);
      return group === undefined ? null : paneOfGroup(group);
    },
    panelFrames() {
      const ids = (region: PanelRegion): string[] => groupsIn(region).map((group) => group.id);
      return {
        left: ids("left"), right: ids("right"), bottom: ids("bottom"),
        all: api.groups.filter((group) => group.panels.length > 0 && !groupHasDocuments(group)).map((group) => group.id)
      };
    },
    detach(ids) {
      for (const id of ids) {
        const panel = api.getPanel(id);
        if (panel !== undefined) api.removePanel(panel);
        if (lastPanel === id) { lastPanel = null; panelFocused = false; }
      }
      // A hidden pane that lost its last frame is not hidden any more.
      for (const region of [...hidden]) if (!api.groups.some((group) => group.element.dataset.naturalHidden === region)) hidden.delete(region);
      changed();
    },
    attach(ids, active, to, order) {
      const wanted = ids.filter((id) => definition(id) !== undefined && api.getPanel(id) === undefined);
      const first = wanted[0];
      if (first === undefined) return;
      placeFirst(first, to);
      const group = api.getPanel(first)?.group;
      if (group === undefined) return;
      let index = group.panels.findIndex((panel) => panel.id === first);
      for (const id of wanted.slice(1)) addPanelTo(id, { referenceGroup: group, index: index += 1 }, definition(id)!.defaultArea);
      const tabs = group.panels.map((panel) => panel.id);
      if (order !== undefined && tabs.every((id) => order.includes(id))) {
        [...tabs].sort((a, b) => order.indexOf(a) - order.indexOf(b)).forEach((id, at) => {
          const panel = api.getPanel(id)!;
          if (group.panels.indexOf(panel) !== at) panel.api.moveTo({ group, index: at });
        });
      }
      (api.getPanel(active) ?? api.getPanel(first))?.api.setActive();
      changed();
    }
  };

  /** Replaces what is in the dock with an arrangement (documents of now, titles from the definitions). */
  function load(layout: DockLayout): readonly MissingPanel[] {
    definitions = panelDefinitions(exo);
    const tabs = exo.state.ui.snapshot().documents;
    const active = tabs.find((tab) => tab.active) ?? tabs[0];
    const { dock: present, missing } = dropMissingPanels(layout, new Set(definitions.map((entry) => entry.id)));
    const clamped = clampLayout(present);
    const next = fillDocuments(clamped, tabs.map((tab) => tab.id), active?.id);
    const panels = Object.fromEntries(Object.entries(next.panels).map(([id, panel]) => {
      const tab = isDocumentId(id) ? tabs.find((entry) => entry.id === documentIdOf(id)) : undefined;
      const title = tab !== undefined ? (tab.dirty ? `${tab.title} ●` : tab.title) : isDocumentId(id) ? "原稿" : definition(id)?.title ?? panel.title;
      return [id, { ...panel, title }];
    }));
    const regions = paneRegions(next);
    editorHost.remove();
    hidden.clear();
    limited = null;
    api.clear();
    api.layout(host.clientWidth || next.grid.width, host.clientHeight || next.grid.height);
    api.fromJSON({ ...next, panels } as unknown as SerializedDockview);
    for (const group of api.groups) {
      const region = regions.get(group.id);
      if (region !== undefined && !group.api.isVisible) {
        group.element.dataset.naturalHidden = region;
        hidden.add(region);
      }
    }
    if (hidden.size > 0) {
      // fromJSON hides the frames but keeps the room of a column whose frames are all hidden: hide them again the way
      // the pane toggle does, then give the panes that are shown their saved sizes back.
      const again = api.groups.filter((group) => group.element.dataset.naturalHidden !== undefined);
      for (const group of again) group.api.setVisible(true);
      for (const group of again) group.api.setVisible(false);
      for (const [region, share] of paneShares(next)) {
        if (hidden.has(region)) continue;
        const group = groupsIn(region)[0];
        if (region === "bottom") group?.api.setSize({ height: Math.round(share * api.height) });
        else group?.api.setSize({ width: Math.round(share * api.width) });
      }
    }
    const ids = api.panels.map((panel) => panel.id);
    focusedDocument = resolveDocumentPanel(ids, EMPTY_DOCUMENT_ID, active?.id) ?? EMPTY_DOCUMENT_ID;
    api.getPanel(focusedDocument)?.api.setActive();
    panelFocused = false;
    lastPanel = null;
    return missing;
  }

  /** The bundled 執筆. */
  const build = (): void => {
    load(bundledDock(BUNDLED_LAYOUTS.writing, host.clientWidth || 1440, host.clientHeight || 840));
  };

  /** Rebuilding takes the editor off the page for a moment, which drops the focus: remembers it, to give it back. */
  function keepTyping(): () => void {
    const typing = editorHost.contains(doc.activeElement) ? (doc.activeElement as HTMLElement) : null;
    return () => { if (typing !== null && typing.isConnected && doc.activeElement !== typing) typing.focus(); };
  }

  function apply(layout: DockLayout): { missing: readonly MissingPanel[] } {
    let missing: readonly MissingPanel[];
    const giveBack = keepTyping();
    const wasSyncing = syncing;
    syncing = true;
    try {
      missing = load(layout);
    } finally {
      syncing = wasSyncing;
    }
    refresh();
    giveBack();
    return { missing };
  }

  function refresh(): void {
    // Core focuses the editor when it opens a document; moving the editor to that document's frame drops the focus.
    const giveBack = keepTyping();
    syncing = true;
    try {
      definitions = panelDefinitions(exo);
      syncDocuments();
      placeEditor();
      giveBack();
      for (const [id, view] of panelViews) drawPanel(view, id);
      for (const update of headerUpdates) update();
    } finally {
      syncing = false;
    }
    changed();
  }

  function reset(): void {
    const giveBack = keepTyping();
    syncing = true;
    try {
      build();
    } finally {
      syncing = false;
    }
    refresh();
    giveBack();
  }

  // Keep the bottom pane within a third of the documents, and documents out of floating windows.
  const offLayout = api.onDidLayoutChange(() => {
    queueMicrotask(() => {
      for (const group of api.groups) {
        if (group.api.location.type === "floating" && groupHasDocuments(group)) {
          const target = api.groups.find((entry) => entry !== group && entry.api.location.type === "grid" && groupHasDocuments(entry));
          group.api.moveTo(target === undefined ? { position: "center" } : { group: target });
        }
      }
      const bottom = groupsIn("bottom").find((group) => group.element.dataset.naturalHidden === undefined);
      if (bottom !== undefined && api.groups.some(groupHasDocuments)) {
        // The whole document area, however it is split.
        const area = centerBox();
        const limit = maxBottomHeight(area.bottom - area.top, bottom.api.height);
        // Both calls report a layout change themselves: only act when something moved, or this never settles.
        // A recreated pane has no constraint yet, so it needs one even at the same number.
        if (limit > 0 && (bottom !== limited || Math.abs(limit - bottomLimit) > 2)) {
          limited = bottom;
          bottomLimit = limit;
          bottom.api.setConstraints({ maximumHeight: limit });
          if (bottom.api.height > limit + 1) bottom.api.setSize({ height: limit });
        }
      }
      for (const update of headerUpdates) update();
    });
  });

  // Right click on a document: core's context-menu entries, drawn with Spectrum.
  const onContextMenu = (event: MouseEvent): void => {
    const target = event.target as Element;
    const panelId = target.closest("[data-document-panel]")?.getAttribute("data-document-panel")
      ?? target.closest("[data-tab-panel]")?.getAttribute("data-tab-panel");
    if (panelId === undefined || panelId === null || !isDocumentId(panelId)) return;
    event.preventDefault();
    event.stopPropagation();
    if (panelId !== focusedDocument) api.getPanel(panelId)?.api.setActive();
    const disabled = disabledCommands(exo);
    const entries: MenuEntry[] = exo.state.ui.contextMenu().map((action, index, all) => ({
      disabled: disabled.has(action.command),
      label: action.label, divider: index > 0 && all[index - 1]!.group !== action.group, run: () => runAction(action)
    }));
    entries.push(
      { label: "右に並べて開く", divider: entries.length > 0, run: () => run("natural.editor.splitRight") },
      { label: "下に並べて開く", run: () => run("natural.editor.splitDown") }
    );
    popupMenu(doc, overlay, event.clientX, event.clientY, "原稿の操作", entries);
  };
  host.addEventListener("contextmenu", onContextMenu, true);

  build();
  refresh();
  const offState = exo.state.ui.onDidChange(refresh);

  return {
    api,
    definitions: () => definitions,
    isOpen: (id) => api.getPanel(id) !== undefined || windows?.has(id) === true,
    attachWindows(next) {
      windows = next;
      next.onDidChange(changed);
      return forWindows;
    },
    regionOfPanel,
    targetPanel: () => lastPanel !== null && api.getPanel(lastPanel) !== undefined ? lastPanel : null,
    focusedPanelActions: () => panelFocused && lastPanel !== null && api.getPanel(lastPanel) !== undefined ? definition(lastPanel)?.contextActions ?? [] : null,
    focusedDocumentGroup: () => api.getPanel(focusedDocument)?.group.element ?? null,
    show, close, float, dock, moveTo, combineWith, frames, split, togglePane, reset, apply,
    capture: () => sanitizeDock(api.toJSON()),
    paneVisible: (region) => !hidden.has(region),
    sync: refresh,
    onDidChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      offState();
      for (const off of [offOverlay, offDrop, offActive, offLayout]) off.dispose();
      for (const type of ["dragend", "drop", "pointerup"]) doc.removeEventListener(type, hideHint, true);
      host.removeEventListener("contextmenu", onContextMenu, true);
      listeners.clear();
      release?.();
      release = null;
      api.dispose();
      editorHost.remove();
    }
  };
}
