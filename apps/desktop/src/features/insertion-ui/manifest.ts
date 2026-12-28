/**
 * Insertion UI manifest (0.2.8, #160): the insertion commands for the #120 syntax, and the contributions that
 * put them (and the 0.2.5 / 0.2.7 commands) on the editor toolbar and the context menus. Pure data.
 * The toolbar stays the compact Context Panel of plan/23 Phase C, grouped, not an Office-style Ribbon.
 */
export const INSERTION_UI_CATEGORY = "執筆";

export const INSERTION_COMMANDS = Object.freeze([
  {
    id: "maginalia.authoring.insertRuby",
    title: "ルビを付ける…",
    description: "選んだ文字（または入力した文字）にルビを付けます。(親文字)[るび] の記法を書き、IME で [ が「 になる心配はありません。一字ずつのルビも付けられます。",
    keywords: ["ruby", "furigana", "reading", "ルビ", "ふりがな", "読み", "振り仮名"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.authoring.insertNote",
    title: "注を入れる",
    description: "選んだ文を注にします（何も選んでいなければ空の注を入れて、中にカーソルを置きます）。^[…] の記法です。",
    keywords: ["note", "footnote", "注", "注釈", "脚注"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.authoring.insertNumberedNote",
    title: "注番号を入れて本文を書く",
    description: "カーソルの位置に注番号 [^1] を入れ、次の見出しの手前に注の本文を書く場所を作って、そこへカーソルを移します。",
    keywords: ["numbered note", "footnote", "endnote", "注番号", "注", "脚注", "後注"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.authoring.insertHeadNote",
    title: "頭注を入れる",
    description: "選んだ文を頭注にします。^[\"…] の記法です（PDF では今は脚注として組みます）。",
    keywords: ["head note", "頭注", "注"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.authoring.insertFootNote",
    title: "脚注を入れる",
    description: "選んだ文を脚注にします。^[_…] の記法です。",
    keywords: ["footnote", "脚注", "注"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.authoring.insertSupplement",
    title: "〔 〕で補う",
    description: "引用の中で引用者が言葉を補うときの〔 〕。選んだ文を〔 〕で囲みます（何も選んでいなければ〔〕を入れて中にカーソルを置きます）。",
    keywords: ["supplement", "bracket", "補記", "補う", "亀甲", "きっこう", "引用者"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.authoring.insertSic",
    title: "（ママ）を付ける",
    description: "原文の誤記をそのまま引くときの（ママ）を、選んだ文（またはカーソル）の直後に付けます。",
    keywords: ["sic", "まま", "ママ", "誤記", "原文", "引用者"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.authoring.insertEmphasisNote",
    title: "（傍点引用者）を付ける",
    description: "引用者が傍点・強調を加えたことを示す（傍点引用者）を、選んだ文（またはカーソル）の直後に付けます。",
    keywords: ["emphasis added", "傍点", "強調", "引用者"],
    when: "editor.hasDocument"
  }
] as const);

/** Japanese palette keywords for core editor commands registered elsewhere (D-INS-03). */
export const CORE_COMMAND_KEYWORDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "maginalia.editor.toggleBold": ["太字", "強い強調"],
  "maginalia.editor.toggleItalic": ["強調", "斜体", "傍点"],
  "maginalia.editor.toggleInlineCode": ["コード"],
  "maginalia.editor.setParagraph": ["本文", "段落"],
  "maginalia.editor.setHeading1": ["見出し", "見出し1"],
  "maginalia.editor.toggleBulletList": ["箇条書き", "リスト"],
  "maginalia.editor.toggleNumberedList": ["番号付き", "番号リスト"],
  "maginalia.editor.toggleBlockquote": ["字下げ", "引用ブロック", "引用"],
  "maginalia.editor.insertInternalLink": ["内部リンク", "リンク"],
  "maginalia.editor.insertExternalLink": ["外部リンク", "リンク", "URL"],
  "maginalia.editor.insertTable": ["表", "テーブル"],
  "maginalia.editor.importImage": ["画像", "図"],
  "maginalia.editor.undo": ["元に戻す"],
  "maginalia.editor.redo": ["やり直し"]
});

export interface ToolbarEntry {
  readonly id: string;
  readonly command: string;
  readonly group: string;
  readonly order: number;
  readonly label: string;
  readonly title: string;
  readonly when?: string;
}

/**
 * Toolbar groups are sorted by name, so names carry a two-digit prefix. Core entries keep their command ids;
 * only their labels become Japanese (D-INS-02).
 */
export const TOOLBAR_ENTRIES: readonly ToolbarEntry[] = Object.freeze([
  { id: "core.utility.undo", command: "maginalia.editor.undo", group: "10-history", order: 10, label: "戻す", title: "元に戻す（Ctrl+Z）" },
  { id: "core.utility.redo", command: "maginalia.editor.redo", group: "10-history", order: 20, label: "やり直す", title: "やり直し（Ctrl+Y）" },
  { id: "core.utility.paragraph", command: "maginalia.editor.setParagraph", group: "20-block", order: 10, label: "本文", title: "本文の段落にする" },
  { id: "core.utility.heading1", command: "maginalia.editor.cycleHeading", group: "20-block", order: 20, label: "見出し", title: "見出し（押すたびに 1 → 2 … 6 → 本文）" },
  { id: "core.utility.bullets", command: "maginalia.editor.toggleBulletList", group: "20-block", order: 30, label: "•", title: "箇条書き" },
  { id: "core.utility.numbers", command: "maginalia.editor.toggleNumberedList", group: "20-block", order: 40, label: "1.", title: "番号付きの箇条書き" },
  { id: "core.utility.quote", command: "maginalia.editor.toggleBlockquote", group: "20-block", order: 50, label: "字下げ", title: "字下げ（引用のように、段落ごと下げる）" },
  { id: "core.utility.bold", command: "maginalia.editor.toggleBold", group: "30-inline", order: 10, label: "太字", title: "太字（Ctrl+B）", when: "editor.hasSelection" },
  { id: "core.utility.italic", command: "maginalia.editor.toggleItalic", group: "30-inline", order: 20, label: "強調", title: "強調（横書きは斜体、縦書きの PDF では傍点）", when: "editor.hasSelection" },
  { id: "core.utility.code", command: "maginalia.editor.toggleInlineCode", group: "30-inline", order: 30, label: "コード", title: "コード", when: "editor.hasSelection" },
  { id: "insertion.utility.ruby", command: "maginalia.authoring.insertRuby", group: "40-authoring", order: 10, label: "ルビ", title: "ルビを付ける…" },
  { id: "insertion.utility.note", command: "maginalia.authoring.insertNote", group: "40-authoring", order: 20, label: "注", title: "注を入れる（頭注・脚注は右クリックかパレット）" },
  { id: "insertion.utility.retreat", command: "maginalia.authoring.toggleRetreat", group: "40-authoring", order: 30, label: "コメント", title: "コメントにする・外す（書き出しには出ません。Ctrl+Shift+5）" },
  { id: "insertion.utility.halfwidth", command: "maginalia.authoring.toHalfWidth", group: "40-authoring", order: 40, label: "半角", title: "選択範囲を半角にする", when: "editor.hasSelection" },
  { id: "insertion.utility.quote-inline", command: "maginalia.quote.insertSelectedInline", group: "50-quote", order: 10, label: "引用を文中に", title: "本棚で選んだ引用を文中に挿入" },
  { id: "insertion.utility.quote-part", command: "maginalia.quote.insertSelectedPart", group: "50-quote", order: 20, label: "引用の一部…", title: "本棚で選んだ引用の一部を挿入" },
  { id: "insertion.utility.quote-toggle", command: "maginalia.quote.toggleDisplay", group: "50-quote", order: 30, label: "文中⇔段落", title: "引用を文中／段落で切り替え" },
  { id: "core.utility.internal-link", command: "maginalia.editor.insertInternalLink", group: "60-insert", order: 10, label: "内部リンク", title: "内部リンクを入れる" },
  { id: "core.utility.external-link", command: "maginalia.editor.insertExternalLink", group: "60-insert", order: 20, label: "リンク", title: "外部リンクを入れる" },
  { id: "core.utility.table", command: "maginalia.editor.insertTable", group: "60-insert", order: 30, label: "表", title: "表を入れる" },
  { id: "core.utility.image", command: "maginalia.editor.importImage", group: "60-insert", order: 40, label: "画像", title: "画像を取り込む" },
  { id: "core.utility.horizontal", command: "maginalia.renderer.setHorizontal", group: "70-presentation", order: 10, label: "横書き", title: "横書きで表示" },
  { id: "core.utility.vertical", command: "maginalia.renderer.setVertical", group: "70-presentation", order: 20, label: "縦書き", title: "縦書きで表示" },
  { id: "core.utility.more", command: "maginalia.workbench.showCommandPalette", group: "90-more", order: 10, label: "その他…", title: "コマンドパレットを開く（Ctrl+Shift+P）" }
]);

export const TOOLBAR_GROUP_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "10-history": "履歴", "20-block": "段落", "30-inline": "文字", "40-authoring": "執筆の記法",
  "50-quote": "引用", "60-insert": "挿入", "70-presentation": "表示", "90-more": "その他"
});

export const INSERTION_MENU = Object.freeze([
  { id: "insertion.menu.selection.ruby", location: "editor.selection", command: "maginalia.authoring.insertRuby", group: "authoring", order: 30 },
  { id: "insertion.menu.selection.note", location: "editor.selection", command: "maginalia.authoring.insertNote", group: "authoring", order: 40 },
  { id: "insertion.menu.selection.headnote", location: "editor.selection", command: "maginalia.authoring.insertHeadNote", group: "authoring", order: 41 },
  { id: "insertion.menu.selection.footnote", location: "editor.selection", command: "maginalia.authoring.insertFootNote", group: "authoring", order: 42 },
  { id: "insertion.menu.selection.numbered-note", location: "editor.selection", command: "maginalia.authoring.insertNumberedNote", group: "authoring", order: 43 },
  { id: "insertion.menu.selection.supplement", location: "editor.selection", command: "maginalia.authoring.insertSupplement", group: "editorial", order: 10 },
  { id: "insertion.menu.selection.sic", location: "editor.selection", command: "maginalia.authoring.insertSic", group: "editorial", order: 20 },
  { id: "insertion.menu.selection.emphasis", location: "editor.selection", command: "maginalia.authoring.insertEmphasisNote", group: "editorial", order: 30 },
  { id: "insertion.menu.caret.ruby", location: "editor.caret", command: "maginalia.authoring.insertRuby", group: "authoring", order: 30 },
  { id: "insertion.menu.caret.note", location: "editor.caret", command: "maginalia.authoring.insertNote", group: "authoring", order: 40 },
  { id: "insertion.menu.caret.headnote", location: "editor.caret", command: "maginalia.authoring.insertHeadNote", group: "authoring", order: 41 },
  { id: "insertion.menu.caret.footnote", location: "editor.caret", command: "maginalia.authoring.insertFootNote", group: "authoring", order: 42 },
  { id: "insertion.menu.caret.numbered-note", location: "editor.caret", command: "maginalia.authoring.insertNumberedNote", group: "authoring", order: 43 },
  { id: "insertion.menu.caret.quote-inline", location: "editor.caret", command: "maginalia.quote.insertSelectedInline", group: "quote", order: 10 },
  { id: "insertion.menu.caret.quote-part", location: "editor.caret", command: "maginalia.quote.insertSelectedPart", group: "quote", order: 20 }
] as const);
