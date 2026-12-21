/** 「この段落は字下げしない」(EDT-15, 2026-12-21): the command and where it appears. Pure data. */
export const PARAGRAPH_INDENT_CATEGORY = "執筆";

export const NO_INDENT_COMMAND = Object.freeze({
  id: "maginalia.authoring.toggleNoIndent",
  title: "この段落は字下げしない（切り替え）",
  description: "書き出しの「段落の字下げ」を、カーソルのある段落だけ外します（引用のあとに文が続くときなど）。もう一度実行すると元に戻ります。ファイルには見えない印 <!-- maginalia:no-indent --> が入ります。",
  keywords: ["indent", "no indent", "noindent", "first line", "字下げ", "字下げしない", "インデント", "段落", "行頭"],
  when: "editor.hasDocument"
} as const);

export const NO_INDENT_MENU = Object.freeze([
  { id: "paragraph-indent.menu.caret", location: "editor.caret", command: NO_INDENT_COMMAND.id, group: "block", order: 60 },
  { id: "paragraph-indent.menu.selection", location: "editor.selection", command: NO_INDENT_COMMAND.id, group: "block", order: 60 }
] as const);
