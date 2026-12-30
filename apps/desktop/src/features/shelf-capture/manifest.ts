/** Shelf capture manifest (0.2.10, #71 A): add the editor selection to the Private Shelf. Pure data. */
export const SHELF_CAPTURE_CATEGORY = "Shelf";

export const SHELF_CAPTURE_COMMANDS = Object.freeze([
  {
    id: "maginalia.shelf.addSelection",
    title: "選んだ文を Shelf に追加…",
    description: "エディタで選んだ文だけを、出典（URL・題・著者。Web ページでなければ URL は無くてもよい）と一緒に Private Shelf の引用として登録します。原稿は変えません。",
    keywords: ["shelf", "add", "capture", "quote", "本棚", "追加", "登録", "保存", "引用", "シェルフ"],
    when: "editor.hasDocument"
  }
] as const);

export const SHELF_CAPTURE_MENU = Object.freeze([
  { id: "shelf-capture.menu.selection.add", location: "editor.selection", command: "maginalia.shelf.addSelection", group: "shelf", order: 10 }
] as const);
