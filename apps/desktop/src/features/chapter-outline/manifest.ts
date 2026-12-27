/** Chapter numbers and outline moves: the commands and where they appear. Pure data. */
export const CHAPTER_OUTLINE_CATEGORY = "執筆";

export const CHAPTER_OUTLINE_COMMANDS = Object.freeze([
  { id: "maginalia.editor.toggleHeadingNumbers", title: "章番号を付ける・外す", when: "",
    description: "見出しの階層から章番号を自動で振ります（## が 1、### が 1-1）。画面と書き出しの両方に出ます。原稿の文字は変えません。",
    keywords: ["chapter", "number", "heading", "章番号", "番号", "見出し", "アウトライン"] },
  { id: "maginalia.editor.cycleHeadingNumberSeparator", title: "章番号の区切りを替える（- , .）", when: "",
    description: "章番号の区切りを、押すたびに - → , → . と替えます。書き出しの設定でも選べます。",
    keywords: ["chapter", "separator", "章番号", "区切り", "ハイフン", "カンマ", "ピリオド"] },
  { id: "maginalia.editor.toggleHeadingUnnumbered", title: "この見出しに章番号を付けない（切り替え）", when: "editor.hasDocument",
    description: "カーソルのある見出しと、その下の見出しを章番号から外します。見出しの頭に >> が入ります（手で打っても同じです）。",
    keywords: ["unnumbered", "escape", ">>", "章番号", "番号なし", "はじめに", "おわりに"] },
  { id: "maginalia.editor.selectOutlineUnit", title: "このまとまりを子ごと選ぶ", when: "editor.hasDocument",
    description: "カーソルのある見出しの節、箇条書きの項目、段落を、下の階層ごと選びます。",
    keywords: ["select", "section", "選ぶ", "節", "まとまり", "子"] },
  { id: "maginalia.editor.moveOutlineUnitUp", title: "このまとまりを上へ移す", when: "editor.hasDocument",
    description: "カーソルのある見出しの節、箇条書きの項目、段落を、下の階層ごと 1 つ上へ移します。",
    keywords: ["move", "up", "section", "上へ", "移動", "節", "並べ替え"] },
  { id: "maginalia.editor.moveOutlineUnitDown", title: "このまとまりを下へ移す", when: "editor.hasDocument",
    description: "カーソルのある見出しの節、箇条書きの項目、段落を、下の階層ごと 1 つ下へ移します。",
    keywords: ["move", "down", "section", "下へ", "移動", "節", "並べ替え"] }
] as const);

export const CHAPTER_OUTLINE_MENU = Object.freeze([
  { id: "chapter-outline.menu.caret.unnumbered", location: "editor.caret", command: "maginalia.editor.toggleHeadingUnnumbered", group: "outline", order: 10, when: "editor.blockType == 'heading'" },
  { id: "chapter-outline.menu.caret.select", location: "editor.caret", command: "maginalia.editor.selectOutlineUnit", group: "outline", order: 20 },
  { id: "chapter-outline.menu.caret.up", location: "editor.caret", command: "maginalia.editor.moveOutlineUnitUp", group: "outline", order: 30 },
  { id: "chapter-outline.menu.caret.down", location: "editor.caret", command: "maginalia.editor.moveOutlineUnitDown", group: "outline", order: 40 }
] as const);
