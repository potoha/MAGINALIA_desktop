/** natural's own commands (natural.*), so the palette reaches everything the mouse reaches. Readings live in core. */
import type { ExoCommandArgs, ExoDisposer, ExoProtocol } from "@maginalia/exo-protocol";
import type { NaturalDock } from "./dock";
import type { LayoutController } from "./layout/controller";
import { FUNCTIONS_PANEL_ID, type PanelRegion } from "./panels";
import type { PanelWindowsController } from "./windows/panel-windows";
import { popupMenu, type MenuEntry } from "./ui";

export const NATURAL_CATEGORY = "画面";

export const NATURAL_COMMANDS = [
  { id: "natural.panel.float", title: "パネルを浮かせる" },
  { id: "natural.panel.dock", title: "浮かせたパネルをペインに戻す" },
  { id: "natural.panel.moveLeft", title: "パネルを左ペインへ移す" },
  { id: "natural.panel.moveRight", title: "パネルを右ペインへ移す" },
  { id: "natural.panel.moveBottom", title: "パネルを下ペインへ移す" },
  { id: "natural.panel.combineWith", title: "パネルをほかの枠とまとめる" },
  { id: "natural.panel.close", title: "パネルを閉じる" },
  { id: "natural.panel.show", title: "パネルを表示する" },
  { id: "natural.panel.openInWindow", title: "パネルを別のウィンドウで開く" },
  { id: "natural.window.returnAll", title: "別ウィンドウを全部メインに戻す" },
  { id: "natural.window.return", title: "別ウィンドウをメインに戻す…" },
  { id: "natural.layout.reset", title: "配置を初期に戻す" },
  { id: "natural.layout.undo", title: "配置を元に戻す" },
  { id: "natural.layout.switch", title: "配置を切り替える…" },
  { id: "natural.layout.save", title: "今の配置を保存…" },
  { id: "natural.layout.manage", title: "配置を管理…" },
  { id: "natural.layout.makeDefault", title: "今の配置を既定にする" },
  { id: "natural.layout.export", title: "配置を JSON で書き出す…" },
  { id: "natural.layout.import", title: "配置を JSON から読み込む…" },
  { id: "natural.functions.show", title: "機能の一覧を開く" },
  { id: "natural.focusPanel", title: "パネルへ移動する" },
  { id: "natural.pane.toggleLeft", title: "左ペインを表示・非表示" },
  { id: "natural.pane.toggleRight", title: "右ペインを表示・非表示" },
  { id: "natural.pane.toggleBottom", title: "下ペインを表示・非表示" },
  { id: "natural.editor.splitRight", title: "原稿を右に並べて開く" },
  { id: "natural.editor.splitDown", title: "原稿を下に並べて開く" }
] as const;

export function registerNaturalCommands(exo: ExoProtocol, doc: Document, overlay: HTMLElement, dock: NaturalDock, layouts: LayoutController, screens: { save(): void; manage(): void }, windows: PanelWindowsController | null): ExoDisposer {
  const pick = (label: string, entries: MenuEntry[]): void => {
    const view = doc.defaultView!;
    // After the palette has closed and given the focus back.
    view.setTimeout(() => popupMenu(doc, overlay, view.innerWidth / 2 - 120, 96, label, entries), 0);
  };
  const choosePanel = (label: string, open: boolean | null, then: (id: string) => void): void => pick(label, dock.definitions()
    .filter((panel) => open === null || dock.isOpen(panel.id) === open)
    .map((panel) => ({ label: panel.title, run: () => then(panel.id) })));
  /** The panel named in the args, else the focused one, else ask. */
  const withPanel = (args: ExoCommandArgs | undefined, label: string, then: (id: string) => void): void => {
    const id = args?.panel ?? dock.targetPanel();
    if (id === null || id === undefined) choosePanel(label, true, then);
    else then(id);
  };
  /** natural.window.*: without child windows there is nothing to do. */
  const returnOne = (id: string | undefined): void => {
    if (windows === null) return;
    const list = windows.list();
    const only = id ?? (list.length === 1 ? list[0]!.id : undefined);
    if (only !== undefined) windows.returnWindow(only);
    else if (list.length > 1) pick("戻すウィンドウ", list.map((entry) => ({ label: entry.label, run: () => windows.returnWindow(entry.id) })));
  };
  const move = (region: PanelRegion) => (args?: ExoCommandArgs) => withPanel(args, "移すパネル", (id) => dock.moveTo(id, region));

  const handlers: Record<typeof NATURAL_COMMANDS[number]["id"], (args?: ExoCommandArgs) => void | Promise<void>> = {
    "natural.panel.float": (args) => withPanel(args, "浮かせるパネル", dock.float),
    "natural.panel.dock": (args) => withPanel(args, "ペインに戻すパネル", dock.dock),
    "natural.panel.moveLeft": move("left"),
    "natural.panel.moveRight": move("right"),
    "natural.panel.moveBottom": move("bottom"),
    "natural.panel.combineWith": (args) => withPanel(args, "まとめるパネル", (id) => {
      if (args?.with !== undefined) dock.combineWith(id, args.with === "new" ? null : args.with);
      else pick("まとめる先の枠", dock.frames(id).map((frame) => ({ label: frame.label, run: () => dock.combineWith(id, frame.panelId) })));
    }),
    "natural.panel.close": (args) => withPanel(args, "閉じるパネル", dock.close),
    "natural.panel.show": (args) => { if (args?.panel === undefined) choosePanel("表示するパネル", null, dock.show); else dock.show(args.panel); },
    "natural.panel.openInWindow": (args) => withPanel(args, "別のウィンドウで開くパネル", (id) => windows?.openInWindow(id, args?.whole === "frame")),
    "natural.window.returnAll": () => windows?.returnAll(),
    "natural.window.return": (args) => returnOne(args?.window),
    "natural.layout.reset": () => layouts.reset(),
    "natural.layout.undo": () => layouts.undo(),
    "natural.layout.switch": (args) => {
      if (args?.layout !== undefined) return layouts.switchTo(args.layout);
      pick("切り替える配置", layouts.list().map((entry, index, all) => ({
        label: entry.name, checked: entry.current, divider: index > 0 && all[index - 1]!.bundled && !entry.bundled, run: () => { void layouts.switchTo(entry.name); }
      })));
    },
    "natural.layout.save": async (args) => { if (args?.layout === undefined) screens.save(); else await layouts.save(args.layout); },
    "natural.layout.manage": () => screens.manage(),
    "natural.layout.makeDefault": () => layouts.makeDefault(),
    "natural.layout.export": (args) => layouts.exportLayout(args?.layout),
    "natural.layout.import": (args) => layouts.importLayout(args?.to === "list" ? "list" : "screen"),
    "natural.functions.show": () => dock.show(FUNCTIONS_PANEL_ID),
    "natural.focusPanel": (args) => { if (args?.panel === undefined) choosePanel("移動するパネル", true, dock.show); else dock.show(args.panel); },
    "natural.pane.toggleLeft": () => dock.togglePane("left"),
    "natural.pane.toggleRight": () => dock.togglePane("right"),
    "natural.pane.toggleBottom": () => dock.togglePane("bottom"),
    "natural.editor.splitRight": () => dock.split("right"),
    "natural.editor.splitDown": () => dock.split("below")
  };

  const disposers = NATURAL_COMMANDS.map((command) => exo.commands.register(
    { id: command.id, title: command.title, category: NATURAL_CATEGORY, keywords: ["natural", "パネル", "配置"] },
    handlers[command.id]
  ));
  return () => { for (const dispose of disposers) dispose(); };
}
