/** Quotation insertion manifest (0.2.7, #126): commands and menu entries. Pure data. The full UI is 0.2.8 (#160). */
export const QUOTE_INSERTION_FEATURE_ID = "maginalia.quote";
export const QUOTE_INSERTION_CATEGORY = "引用";

export const QUOTE_INSERTION_COMMANDS = Object.freeze([
  {
    id: "maginalia.quote.insertSelectedInline",
    title: "選んだ引用を文中に挿入",
    description: "本棚で選んだ引用を、カーソルの位置に文中の引用（「…」と出典）として挿入します。段落を分けません。",
    keywords: ["inline", "quote", "insert", "引用", "文中", "インライン", "挿入", "かぎかっこ"],
    when: "editor.hasDocument && shelf.resultSelected"
  },
  {
    id: "maginalia.quote.insertSelectedPart",
    title: "選んだ引用の一部を挿入…",
    description: "本棚で選んだ引用のうち、いくつかの範囲だけを挿入します。範囲の間には（中略）が入り、（前略）（後略）も付けられます。引用文は原稿に書き写さず、元の引用を指したままです。",
    keywords: ["partial", "excerpt", "ellipsis", "quote", "引用", "一部", "部分", "中略", "前略", "後略", "挿入"],
    when: "editor.hasDocument && shelf.resultSelected"
  },
  {
    id: "maginalia.quote.toggleDisplay",
    title: "引用を文中／段落で切り替え",
    description: "カーソルのある引用を、文中の引用と、段落として独立した引用とで切り替えます。引用文や範囲は変えません。",
    keywords: ["inline", "block", "quote", "toggle", "引用", "文中", "段落", "切り替え"],
    when: "editor.hasQuoteRef"
  },
  {
    id: "maginalia.quote.excerptAtCursor",
    title: "この引用から一部を切り出す…",
    description: "原稿に入っている引用（カーソルのある引用）から、使う部分だけを選び直します。範囲の間には（中略）が入ります。全文に戻すこともできます。本棚の引用文は変えず、原稿にも書き写しません。元に戻す 1 回で戻ります。",
    keywords: ["excerpt", "trim", "cut", "partial", "quote", "引用", "切り出す", "切り出し", "一部", "部分", "範囲", "短く", "中略", "前略", "後略", "トリミング"],
    when: "editor.hasQuoteRef"
  }
] as const);

export const QUOTE_INSERTION_MENU = Object.freeze([
  { id: "quote.menu.quote-ref.toggleDisplay", location: "editor.quote-ref", command: "maginalia.quote.toggleDisplay", group: "quote", order: 20 },
  { id: "quote.menu.quote-ref.excerpt", location: "editor.quote-ref", command: "maginalia.quote.excerptAtCursor", group: "quote", order: 25 }
] as const);
