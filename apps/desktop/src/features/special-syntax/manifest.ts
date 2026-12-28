/** Special authoring syntax manifest (0.2.5, #120): commands and menu entries. Pure data. */
export const SPECIAL_SYNTAX_FEATURE_ID = "maginalia.authoring";
export const SPECIAL_SYNTAX_COMMAND_CATEGORY = "執筆";

export const SPECIAL_SYNTAX_COMMANDS = Object.freeze([
  {
    id: "maginalia.authoring.toggleRetreat",
    title: "コメントにする・外す",
    description: "段落、または選んだ範囲を、自分用のコメントにします。もう一度で元に戻します。コメントは書き出しに出ません（原稿では %% の記法です）。",
    keywords: ["retreat", "memo", "comment", "%%", "退避", "メモ", "コメント"]
  },
  {
    id: "maginalia.authoring.toHalfWidth",
    title: "選択範囲を半角にする",
    description: "選んだ範囲の全角英数字・記号を半角にします。「」は [] にします。。と、は変えません。",
    keywords: ["half-width", "hankaku", "ascii", "半角", "全角"]
  },
  {
    id: "maginalia.authoring.toggleBouten",
    title: "傍点を付ける・外す",
    description: "選んだ文字に傍点を付けます。もう一度で外します。《《文字》》の記法で、横書きでも縦書きでも傍点になります。",
    keywords: ["emphasis dots", "bouten", "傍点", "圏点", "強調", "《《"]
  }
] as const);

/** Defaults live in the central keybinding table; this mirrors them for the boundary test. */
export const SPECIAL_SYNTAX_DEFAULT_KEYBINDINGS = Object.freeze({
  "maginalia.authoring.toggleRetreat": "Mod+Shift+%"
} as const);

export const SPECIAL_SYNTAX_MENU = Object.freeze([
  { id: "authoring.menu.caret.retreat", location: "editor.caret", command: "maginalia.authoring.toggleRetreat", group: "authoring", order: 10 },
  { id: "authoring.menu.selection.retreat", location: "editor.selection", command: "maginalia.authoring.toggleRetreat", group: "authoring", order: 10 },
  { id: "authoring.menu.selection.halfwidth", location: "editor.selection", command: "maginalia.authoring.toHalfWidth", group: "authoring", order: 20 },
  { id: "authoring.menu.selection.bouten", location: "editor.selection", command: "maginalia.authoring.toggleBouten", group: "authoring", order: 25 }
] as const);
