/** What can be done with layouts (the natural.layout.* commands, the 配置 menu and the 配置 settings all come here). */
import type { ExoStorage } from "@maginalia/exo-protocol";
import { BUNDLED_LAYOUTS, bundledDock } from "./bundled";
import { createLayoutFile, parseLayout, serializeLayout } from "./format";
import type { LayoutPersistence, NamedDock } from "./persistence";
import { DEFAULT_LAYOUT_FILE, EXPORT_EXTENSION, WORKSPACES_FILE, type LayoutFile } from "./types";
import { MAX_WORKSPACES, cleanName, freeName, isBundledName, parseWorkspaces, serializeWorkspaces } from "./workspaces";

export const UNDO_LABEL = "元に戻す";
const APP = { scope: "app" } as const;

export type NoticeListener = LayoutControllerDeps["notify"];

export interface LayoutEntry { readonly name: string; readonly bundled: boolean; readonly current: boolean }

export interface LayoutControllerDeps {
  readonly storage: Pick<ExoStorage, "readFile" | "writeFile" | "quarantineFile" | "exportFile" | "importFile">;
  readonly persistence: Pick<LayoutPersistence, "name" | "current" | "replace" | "rename" | "undo" | "resetToDefault">;
  /** Size of the dock, for the bundled layouts. */
  readonly size: () => { readonly width: number; readonly height: number };
  readonly notify: (message: string, action?: { readonly label: string; readonly run: () => void }) => void;
  readonly confirm: (title: string, message: string) => Promise<boolean>;
}

export interface LayoutController {
  /** Reads the person's own layouts. */
  start(): Promise<void>;
  /** The bundled ones first, then the person's own. */
  list(): readonly LayoutEntry[];
  currentName(): string;
  switchTo(name: string): Promise<void>;
  /** Keeps what is on screen under a name (asks before replacing one). */
  save(name: string): Promise<boolean>;
  rename(from: string, to: string): Promise<boolean>;
  remove(name: string): Promise<void>;
  makeDefault(): Promise<void>;
  reset(): Promise<void>;
  undo(): Promise<void>;
  /** Without a name: what is on screen. */
  exportLayout(name?: string): Promise<void>;
  /** `list` adds the file to the person's own layouts instead of putting it on screen. */
  importLayout(to: "screen" | "list"): Promise<void>;
  /** The list or the current name changed. */
  changed(): void;
  onDidChange(listener: () => void): () => void;
  /** What was said through `notify`, for a screen that shows it where the person is. */
  onDidNotify(listener: NoticeListener): () => void;
}

export function createLayoutController(deps: LayoutControllerDeps): LayoutController {
  const { storage, persistence } = deps;
  const listeners = new Set<() => void>();
  let own: readonly LayoutFile[] = [];
  /** False when the file could not be read: it must not be overwritten. */
  let usable = true;
  let ready: Promise<void> = Promise.resolve();

  const changed = (): void => { for (const listener of [...listeners]) listener(); };
  const noticeListeners = new Set<NoticeListener>();
  const notify: NoticeListener = (message, action) => {
    deps.notify(message, action);
    for (const listener of [...noticeListeners]) listener(message, action);
  };
  const undoAction = { label: UNDO_LABEL, run: () => { void undo(); } };

  async function read(): Promise<void> {
    const result = await storage.readFile(APP, WORKSPACES_FILE);
    if (result.kind === "missing") return;
    const parsed = result.kind === "ok" ? parseWorkspaces(result.text) : undefined;
    if (parsed === undefined) {
      usable = false;
      notify("保存した配置の一覧を読み込めませんでした。同梱の配置だけを使えます");
      return;
    }
    own = parsed?.layouts ?? [];
    if (parsed !== null && !parsed.dropped) return;
    // Keep the original before anything is written over it.
    usable = await storage.quarantineFile(APP, WORKSPACES_FILE);
    if (usable && own.length > 0) await storage.writeFile(APP, WORKSPACES_FILE, serializeWorkspaces(own));
    notify(usable
      ? "保存した配置の一覧に読めないものがありました。元のファイルは workspaces.broken-日時.json に残しています"
      : "保存した配置の一覧に読めないものがありました。このファイルは書き換えません");
  }

  /** Writes the new list; the old one stays when it cannot be written. */
  async function store(next: readonly LayoutFile[]): Promise<boolean> {
    if (!usable || !await storage.writeFile(APP, WORKSPACES_FILE, serializeWorkspaces(next))) {
      notify("配置の一覧を保存できませんでした");
      return false;
    }
    own = next;
    changed();
    return true;
  }

  function find(name: string): NamedDock | null {
    const bundled = Object.values(BUNDLED_LAYOUTS).find((layout) => layout.name === name);
    if (bundled !== undefined) {
      const { width, height } = deps.size();
      return { name, dock: bundledDock(bundled, width, height) };
    }
    return own.find((layout) => layout.name === name) ?? null;
  }

  function checkedName(value: string): string | null {
    const name = cleanName(value);
    if (name === null) notify("配置の名前は 1〜80 文字で入れてください");
    else if (isBundledName(name)) notify(`「${name}」は同梱の配置の名前なので使えません。別の名前にしてください`);
    else return name;
    return null;
  }

  async function undo(): Promise<void> {
    const result = await persistence.undo();
    if (!result.applied) notify("元に戻す配置はありません");
    else if (result.message !== undefined) notify(result.message);
  }

  return {
    start() {
      ready = read().then(changed);
      return ready;
    },
    list() {
      const current = persistence.name();
      return [
        ...Object.values(BUNDLED_LAYOUTS).map((layout) => ({ name: layout.name, bundled: true, current: layout.name === current })),
        ...own.map((layout) => ({ name: layout.name, bundled: false, current: layout.name === current }))
      ];
    },
    currentName: () => persistence.name(),
    async switchTo(name) {
      await ready;
      const next = find(name);
      if (next === null) { notify(`配置「${name}」はありません`); return; }
      const result = await persistence.replace(next);
      if (!result.applied) notify(`配置「${name}」に切り替えられませんでした`);
      else if (result.message !== undefined) notify(result.message);
    },
    async save(value) {
      await ready;
      const name = checkedName(value);
      if (name === null) return false;
      const layout = persistence.current(name);
      if (layout === null) { notify("今の配置を読み取れませんでした"); return false; }
      const exists = own.some((entry) => entry.name === name);
      if (exists && !await deps.confirm("配置の保存", `「${name}」はもうあります。今の配置で置き換えますか？`)) return false;
      if (!exists && own.length >= MAX_WORKSPACES) { notify(`保存できる配置は ${MAX_WORKSPACES} 個までです`); return false; }
      if (!await store(exists ? own.map((entry) => (entry.name === name ? layout : entry)) : [...own, layout])) return false;
      persistence.rename(name);
      notify(`今の配置を「${name}」として保存しました`);
      return true;
    },
    async rename(from, value) {
      await ready;
      const name = checkedName(value);
      if (name === null || !own.some((entry) => entry.name === from)) return false;
      if (name === from) return true;
      if (own.some((entry) => entry.name === name)) { notify(`「${name}」はもうあります。別の名前にしてください`); return false; }
      if (!await store(own.map((entry) => (entry.name === from ? { ...entry, name } : entry)))) return false;
      if (persistence.name() === from) persistence.rename(name);
      return true;
    },
    async remove(name) {
      await ready;
      if (!own.some((entry) => entry.name === name)) return;
      if (!await deps.confirm("配置の削除", `保存した配置「${name}」を削除します。元に戻せません。今の画面の並びは変わりません。`)) return;
      if (!await store(own.filter((entry) => entry.name !== name))) return;
      if (persistence.name() === name) persistence.rename("");
    },
    async makeDefault() {
      const layout = persistence.current();
      const ok = layout !== null && await storage.writeFile(APP, DEFAULT_LAYOUT_FILE, serializeLayout(layout));
      notify(ok ? "今の配置を既定にしました。配置のない Project はこの並びで開きます" : "既定の配置を保存できませんでした");
    },
    async reset() {
      const result = await persistence.resetToDefault();
      if (result.applied) notify(result.message ?? "配置を初期に戻しました", undoAction);
    },
    undo,
    async exportLayout(name) {
      await ready;
      const named = name === undefined ? null : find(name);
      if (name !== undefined && named === null) { notify(`配置「${name}」はありません`); return; }
      // A saved layout is a whole file (windows and closed panels included); a bundled one is only its dock.
      const layout = named === null ? persistence.current()
        : "format" in named ? { ...(named as LayoutFile), scope: "app" as const }
          : createLayoutFile(named.dock, { name: named.name, scope: "app" });
      if (layout === null) { notify("今の配置を読み取れませんでした"); return; }
      const result = await storage.exportFile({ title: "配置を JSON で書き出す", extension: EXPORT_EXTENSION, fileName: layout.name === "" ? "配置" : layout.name, text: serializeLayout(layout) });
      if (result !== "cancelled") notify(result === "saved" ? "配置を書き出しました" : "配置を書き出せませんでした");
    },
    async importLayout(to) {
      await ready;
      const file = await storage.importFile({ title: "配置を JSON から読み込む", extension: EXPORT_EXTENSION });
      if (file.kind === "cancelled") return;
      if (file.kind !== "ok") { notify(file.kind === "error" ? file.message : "ファイルを読み込めませんでした。"); return; }
      const parsed = parseLayout(file.text);
      if (parsed.kind !== "ok") {
        notify(parsed.kind === "too-new" ? "新しい版の MAGINALIA で書き出された配置なので、読み込めません" : "配置のファイルではないか、壊れているため、読み込めませんでした");
        return;
      }
      const { layout } = parsed;
      if (to === "list") {
        if (own.length >= MAX_WORKSPACES) { notify(`保存できる配置は ${MAX_WORKSPACES} 個までです`); return; }
        const name = freeName(cleanName(layout.name) ?? "読み込んだ配置", own);
        if (await store([...own, { ...layout, name }])) notify(`配置「${name}」を一覧に追加しました`);
        return;
      }
      if (!await deps.confirm("配置の読み込み", "今の配置を置き換えます。よろしいですか？")) return;
      const result = await persistence.replace(layout);
      if (result.applied) notify(result.message === undefined ? "配置を読み込みました" : `配置を読み込みました。${result.message}`, undoAction);
      else notify("この配置は使えませんでした。今の配置のままです");
    },
    changed,
    onDidChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onDidNotify(listener) {
      noticeListeners.add(listener);
      return () => { noticeListeners.delete(listener); };
    }
  };
}
