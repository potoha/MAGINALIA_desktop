/**
 * Where every command stands: a menu of the menu bar and a named group in it. The menus and the 機能の一覧 panel are both
 * made from the registry through this table, so a new command appears by itself; only new kinds of ids need a line.
 */
import type { ExoCommandDescriptor, ExoProtocol } from "@maginalia/exo-protocol";

export const MENU_NAMES = ["ファイル", "編集", "挿入", "表示", "ヘルプ"] as const;
export type MenuName = typeof MENU_NAMES[number];
export interface FunctionPlace { readonly menu: MenuName; readonly group: string }

/**
 * The first entry whose id prefix matches wins. "a.b" matches "a.b" and "a.b.c", not "a.bc"; "a.b*" matches all three.
 * Groups are shown in the order they first appear; a menu shows its first group directly and the others to the side.
 */
const PLACES: readonly (readonly [string, MenuName, string])[] = [
  ["maginalia.document.save", "ファイル", "文書"],
  ["maginalia.document.export*", "ファイル", "書き出し"],
  ["maginalia.document.preflight", "ファイル", "書き出し"],
  ["maginalia.document.activate*", "表示", "タブ"],
  ["maginalia.document", "ファイル", "文書"],
  ["maginalia.documentHistory", "ファイル", "文書"],
  ["maginalia.workbench.showQuickOpen", "ファイル", "文書"],
  ["maginalia.authoring.insertNote", "挿入", "注・ルビ"],
  ["maginalia.explorer.insertSyncedBlock", "挿入", "引用と同期ブロック"],
  ["maginalia.explorer", "ファイル", "ファイルとフォルダー"],
  ["maginalia.referenceView", "ファイル", "別の Project の文書"],
  ["maginalia.project.insertExcerpt", "挿入", "引用と同期ブロック"],
  ["maginalia.project", "ファイル", "Project"],
  ["maginalia.workdesk", "ファイル", "Research Table"],
  ["maginalia.export", "ファイル", "書き出し"],
  ["maginalia.exportPreset", "ファイル", "書き出し"],
  ["maginalia.renderer.set*", "ファイル", "書き出し"],
  ["maginalia.repository", "ファイル", "保存した版"],
  ["maginalia.history.autosave", "ファイル", "保存した版"],
  ["maginalia.sync", "ファイル", "バックアップ"],
  ["maginalia.shelf.insertSelectedQuote", "挿入", "引用と同期ブロック"],
  ["maginalia.shelf", "ファイル", "本棚"],
  ["maginalia.knowledge", "ファイル", "資料"],
  ["maginalia.collector", "ファイル", "Collector"],
  ["maginalia.settings", "ファイル", "設定"],
  ["maginalia.mods", "ファイル", "MOD"],
  ["maginalia.editor.undo", "編集", "取り消し"],
  ["maginalia.editor.redo", "編集", "取り消し"],
  ["maginalia.editor.findInDocument", "編集", "さがす"],
  ["maginalia.editor.replaceInDocument", "編集", "さがす"],
  ["maginalia.search", "編集", "さがす"],
  ["maginalia.libraryIndex", "編集", "さがす"],
  ["maginalia.editor.insert*", "挿入", "画像・リンク・表"],
  ["maginalia.editor.import*", "挿入", "画像・リンク・表"],
  ["maginalia.editor.toggleLivePreview", "表示", "原稿の見え方"],
  ["maginalia.editor.toggleOutlineIndent", "表示", "原稿の見え方"],
  ["maginalia.editor.toggleHeadingNumbers", "表示", "原稿の見え方"],
  ["maginalia.editor.cycleHeadingNumberSeparator", "表示", "原稿の見え方"],
  ["maginalia.editor.selectOutlineUnit", "編集", "まとまりの移動"],
  ["maginalia.editor.moveOutlineUnitUp", "編集", "まとまりの移動"],
  ["maginalia.editor.moveOutlineUnitDown", "編集", "まとまりの移動"],
  ["maginalia.editor.setImageSize", "編集", "画像の大きさと揃え"],
  ["maginalia.editor.alignImage*", "編集", "画像の大きさと揃え"],
  ["maginalia.editor", "編集", "書式"],
  ["maginalia.authoring.toggleNoIndent", "編集", "書式"],
  ["maginalia.table", "編集", "表"],
  ["maginalia.authoring.toHalfWidth", "編集", "表記"],
  ["maginalia.authoring.toFullWidth", "編集", "表記"],
  ["maginalia.authoring.removeBlankLines", "編集", "表記"],
  ["maginalia.authoring.collapseSpaces", "編集", "表記"],
  ["maginalia.authoring.joinLines", "編集", "表記"],
  ["maginalia.authoring.removeSpaces", "編集", "表記"],
  ["maginalia.notation", "編集", "表記"],
  ["maginalia.link", "編集", "リンク"],
  ["maginalia.authoring", "挿入", "注・ルビ"],
  ["maginalia.quote", "挿入", "引用と同期ブロック"],
  ["maginalia.syncedBlock", "挿入", "引用と同期ブロック"],
  ["maginalia.citations", "挿入", "出典と参考文献"],
  ["maginalia.references", "挿入", "出典と参考文献"],
  ["maginalia.bibliography", "挿入", "出典と参考文献"],
  ["maginalia.renderer", "表示", "原稿の見え方"],
  ["maginalia.theme", "表示", "テーマと大きさ"],
  ["natural.scale", "表示", "テーマと大きさ"],
  ["maginalia.exo", "表示", "画面の形"],
  ["exo", "表示", "画面の形"],
  ["maginalia.manuscriptCount", "表示", "文字数とページ数"],
  ["maginalia.writingStats", "表示", "執筆の記録"],
  ["natural.layout", "表示", "配置"],
  ["natural.functions", "ヘルプ", "使い方"],
  ["natural", "表示", "パネルとウィンドウ"],
  ["simple", "表示", "パネルとウィンドウ"],
  ["maginalia.workbench.showCommandPalette", "ヘルプ", "使い方"],
  ["maginalia.help", "ヘルプ", "使い方"],
  ["maginalia.tutorial", "ヘルプ", "使い方"]
];

const matches = (pattern: string, id: string): boolean =>
  pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern || id.startsWith(`${pattern}.`);

/** Anything unknown (a Mod's command) goes to ヘルプ under the category it was registered with. */
export function placeOf(command: Pick<ExoCommandDescriptor, "id" | "category">): FunctionPlace {
  const known = PLACES.find(([pattern]) => matches(pattern, command.id));
  if (known !== undefined) return { menu: known[1], group: known[2] };
  return { menu: "ヘルプ", group: command.category?.trim() || "MOD の機能" };
}

/** Commands that only move the classic screen's own parts do nothing here: core says so in their `when`. */
export const isClassicOnly = (command: Pick<ExoCommandDescriptor, "when">): boolean =>
  (command.when ?? "").split("&&").some((clause) => clause.trim() === "screen.classic");

export interface FunctionEntry { readonly id: string; readonly title: string; readonly disabled: boolean }
export interface FunctionGroup extends FunctionPlace { readonly entries: readonly FunctionEntry[] }

/**
 * Every public command, in the order of the menus and of the table above. `words` names them (words.ts). This file
 * imports types only, so that the reach map's script can load it without a build.
 */
export function functionGroups(exo: Pick<ExoProtocol, "commands">, words: (id: string, title: string) => string = (_id, title) => title): FunctionGroup[] {
  const enabled = new Set(exo.commands.list().map((entry) => entry.id));
  const groups = new Map<string, { place: FunctionPlace; entries: FunctionEntry[] }>();
  for (const command of exo.commands.list({ includeDisabled: true })) {
    if (isClassicOnly(command)) continue;
    const place = placeOf(command);
    const key = `${place.menu}/${place.group}`;
    const group = groups.get(key) ?? { place, entries: [] };
    group.entries.push({ id: command.id, title: words(command.id, command.title), disabled: !enabled.has(command.id) });
    groups.set(key, group);
  }
  const order = (place: FunctionPlace): number => {
    const index = PLACES.findIndex((entry) => entry[1] === place.menu && entry[2] === place.group);
    return MENU_NAMES.indexOf(place.menu) * 1000 + (index < 0 ? 999 : index);
  };
  return [...groups.values()].sort((a, b) => order(a.place) - order(b.place)).map(({ place, entries }) => ({ ...place, entries }));
}
