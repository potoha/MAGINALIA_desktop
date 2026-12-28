import { GLYPH_NAMES, glyphElement } from "./glyphs";
import { TOOL_ICONS } from "./toolbar-items";

/**
 * The icon list (issue 53): which picture stands beside the words of a command or a view. An icon stands alone only on
 * the manuscript toolbar and the file buttons (PO 2026-12-23 and 25), where the name is the tooltip.
 * The pictures are Spectrum workflow icons (Apache-2.0); icon-elements.ts loads the ones named here. A command that is
 * not listed takes its group's icon, and without one it is shown in words only.
 */
const COMMAND_ICONS: Readonly<Record<string, string>> = {
  "maginalia.document.save": "save-floppy",
  "maginalia.document.open": "folder-open",
  "maginalia.document.preflight": "checkmark-circle",
  "maginalia.document.closeView": "close",
  "maginalia.explorer.newFolder": "folder-add",
  "maginalia.explorer.newBody": "file-add",
  "maginalia.explorer.newMemo": "mg-memo",
  "maginalia.explorer.newDraft": "file-add",
  "maginalia.explorer.newOther": "file-add",
  "maginalia.explorer.rename": "rename",
  "maginalia.explorer.delete": "delete",
  "maginalia.project.open": "folder-open",
  "maginalia.workdesk.return": "home",
  "maginalia.referenceView.open": "preview",
  "maginalia.workdesk.createProject": "project-add",
  "maginalia.workdesk.registerProject": "project-add-into",
  "maginalia.shelf.refresh": "refresh",
  "maginalia.shelf.insertSelectedQuote": "add-content",
  "maginalia.knowledge.search": "search",
  "maginalia.editor.undo": "undo",
  "maginalia.editor.redo": "redo",
  "maginalia.editor.replaceInDocument": "find-and-replace",
  "maginalia.editor.toggleBold": "text-bold",
  "maginalia.editor.toggleItalic": "text-italic",
  "maginalia.editor.toggleBulletList": "list-bulleted",
  "maginalia.editor.toggleNumberedList": "list-numbered",
  "maginalia.editor.toggleInlineCode": "code",
  "maginalia.editor.importImage": "image-add",
  "maginalia.editor.insertTable": "table",
  "maginalia.editor.insertExternalLink": "link",
  "maginalia.editor.insertInternalLink": "link",
  "maginalia.renderer.showSource": "code",
  "maginalia.renderer.showEdit": "edit",
  "maginalia.renderer.showPreview": "preview",
  "maginalia.renderer.showPrintView": "print",
  "maginalia.settings.open": "settings",
  "maginalia.settings.shortcuts": "keyboard",
  "maginalia.help.openManual": "help-circle",
  "maginalia.help.cheatSheet": "keyboard",
  "maginalia.workbench.showCommandPalette": "search",
  "natural.functions.show": "view-list",
  "natural.layout.reset": "revert",
  "natural.panel.openInWindow": "open-in"
};

const GROUP_ICONS: Readonly<Record<string, string>> = {
  "文書": "file-text",
  "書き出し": "export",
  "ファイルとフォルダー": "folder",
  "Project": "folder",
  "Research Table": "home",
  "保存した版": "history",
  "本棚": "collection",
  "資料": "files",
  "設定": "settings",
  "MOD": "plugin",
  "さがす": "search",
  "書式": "text",
  "表": "table",
  "リンク": "link",
  "注・ルビ": "comment-text",
  "画像・リンク・表": "image",
  "画像の大きさと揃え": "image",
  "テーマと大きさ": "color",
  "執筆の記録": "chart-trend",
  "配置": "layout",
  "使い方": "help-circle"
};

const VIEW_ICONS: Readonly<Record<string, string>> = {
  workspace: "folder",
  outline: "list-bulleted",
  library: "collection",
  search: "search",
  references: "comment-text",
  properties: "info-circle",
  record: "chart-trend",
  intake: "mg-inbox",
  preflight: "checkmark-circle",
  history: "history",
  historyTree: "history",
  screen: "color",
  functions: "view-list"
};
/** The rows of the file tree (file-tree.ts); the others it uses are named above. */
export const FILE_ICONS = { folder: "folder", markdown: "file-text", image: "image", file: "document", project: "collection" } as const;

export const iconForCommand = (id: string, group?: string): string | undefined =>
  COMMAND_ICONS[id] ?? (group === undefined ? undefined : GROUP_ICONS[group]);
export const iconForGroup = (group: string): string | undefined => GROUP_ICONS[group];
export const iconForView = (id: string): string | undefined => VIEW_ICONS[id];

export const ICON_NAMES: readonly string[] = [...new Set([COMMAND_ICONS, GROUP_ICONS, VIEW_ICONS, FILE_ICONS].flatMap((list) => Object.values(list)).concat(TOOL_ICONS))].filter((name) => !GLYPH_NAMES.includes(name)).sort();

/** The picture as an element of `doc`; decoration only, so it is hidden from screen readers. */
export function iconElement(doc: Document, name: string): Element {
  if (GLYPH_NAMES.includes(name)) return glyphElement(doc, name);
  const icon = doc.createElement(`sp-icon-${name}`);
  icon.classList.add("exo-natural-icon");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("size", "s");
  return icon;
}
