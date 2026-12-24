/** Formats added for natural's toolbar (NTB-03). Pure data; every screen reaches them through the Command Registry. */
export const TEXT_FORMAT_COMMAND_CATEGORY = "書式";

export const TEXT_FORMAT_COMMANDS = Object.freeze([
  { id: "maginalia.editor.clearFormatting", title: "書式を消す", selection: true, keywords: ["clear", "formatting", "書式", "消す", "解除"],
    description: "選んだ文から、太字・強調・打ち消し・下線・ハイライト・コードの記号を外します。文字、リンク、引用、注、ルビ、コメント、見出しは変えません。" },
  { id: "maginalia.editor.toggleStrikethrough", title: "打ち消し線を付ける・外す", selection: true, keywords: ["strikethrough", "delete", "打ち消し", "取り消し線", "~~"],
    description: "選んだ文を打ち消し線にします。もう一度で外します（~~文~~ の記法）。" },
  { id: "maginalia.editor.toggleUnderline", title: "下線を付ける・外す", selection: true, keywords: ["underline", "下線", "傍線", "<u>"],
    description: "選んだ文に下線を引きます。もう一度で外します（<u>文</u> の記法）。" },
  { id: "maginalia.editor.toggleHighlight", title: "ハイライトを付ける・外す", selection: true, keywords: ["highlight", "marker", "ハイライト", "蛍光ペン", "マーカー", "=="],
    description: "選んだ文に色を付けます。もう一度で外します（==文== の記法）。" },
  { id: "maginalia.editor.toggleChecklist", title: "チェックリストにする・外す", selection: false, keywords: ["checklist", "task", "todo", "チェックリスト", "チェックボックス", "やること"],
    description: "カーソルのある行、または選んだ行を、チェックの付く箇条書きにします。もう一度で外します（- [ ] の記法）。" },
  { id: "maginalia.editor.insertHorizontalRule", title: "区切り線を入れる", selection: false, keywords: ["horizontal", "rule", "divider", "区切り線", "罫線", "---"],
    description: "カーソルの位置に区切り線を入れます。前後に空行を入れます（--- の記法）。" }
] as const);
