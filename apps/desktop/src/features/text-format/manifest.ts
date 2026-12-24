/** Formats and the toolbox added for natural's toolbar (NTB-03, 04). Pure data; every screen reaches them through the Command Registry. */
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
    description: "カーソルの位置に区切り線を入れます。前後に空行を入れます（--- の記法）。" },
  { id: "maginalia.authoring.toFullWidth", title: "選択範囲を全角にする", selection: true, keywords: ["full-width", "zenkaku", "全角", "半角"],
    description: "選んだ範囲の半角の英数字を全角にします。コード、リンク先、引用の印は変えません。" },
  { id: "maginalia.authoring.removeBlankLines", title: "選択範囲の空行を削除", selection: true, keywords: ["blank", "empty", "line", "空行", "削除", "詰める"],
    description: "選んだ範囲の空の行を取り除きます。空白だけの行も空の行と見ます。空行で分けた段落は 1 つにつながります。" },
  { id: "maginalia.authoring.collapseSpaces", title: "選択範囲の余分な空白をまとめる", selection: true, keywords: ["space", "whitespace", "trim", "空白", "スペース", "まとめる"],
    description: "選んだ範囲の続いた空白を 1 つにし、行の終わりの空白を取り除きます。段落の頭の字下げは残します。" },
  { id: "maginalia.authoring.joinLines", title: "選択範囲の行を結合", selection: true, keywords: ["join", "line", "break", "改行", "結合", "つなげる"],
    description: "選んだ範囲の改行を取り除いて、1 つの段落にします。英単語の間には空白を 1 つ入れます。見出し・箇条書き・表はそのままです。" },
  { id: "maginalia.authoring.removeSpaces", title: "選択範囲の空白をすべて削除", selection: true, keywords: ["space", "remove", "空白", "スペース", "削除"],
    description: "選んだ範囲の空白を、段落の頭の字下げも含めて取り除きます。英単語の間の空白は残します。" }
] as const);
