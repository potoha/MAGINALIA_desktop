/**
 * The manuscript toolbar (specs/natural-toolbar.md): what stands on it, in the order agreed on 2026-12-23. Data only: every
 * entry names a command of the registry. The words are natural's own, since some command titles are still English.
 */
export interface ToolEntry { readonly label: string; readonly command: string; readonly icon: string }
export interface ToolItem extends Omit<ToolEntry, "command"> {
  /** What a press runs; without it a press opens the list. */
  readonly command?: string;
  /** The list under ▾. */
  readonly menu?: readonly ToolEntry[];
  /** Opens the table window instead of a list. */
  readonly table?: true;
}

const entry = (label: string, command: string, icon: string): ToolEntry => ({ label, command, icon });
const tool = (label: string, command: string, icon: string, more: Pick<ToolItem, "menu" | "table"> = {}): ToolItem => ({ label, command, icon, ...more });
const list = (label: string, icon: string, menu: readonly ToolEntry[]): ToolItem => ({ label, icon, menu });

export const TOOL_GROUPS: readonly (readonly ToolItem[])[] = [
  [tool("書式を消す", "maginalia.editor.clearFormatting", "erase")],
  [
    tool("見出し 2", "maginalia.editor.setHeading2", "mg-h2"),
    tool("見出し 3", "maginalia.editor.setHeading3", "mg-h3"),
    // PO 2026-12-25: each press goes one level down, and after 6 back to the body.
    tool("見出し（押すたびに 1 つ下がり、6 の次は本文）", "maginalia.editor.cycleHeading", "mg-h", { menu: [
      entry("本文に戻す", "maginalia.editor.setParagraph", "text-paragraph"),
      entry("見出し 1", "maginalia.editor.setHeading1", "mg-h1"),
      entry("見出し 2", "maginalia.editor.setHeading2", "mg-h2"),
      entry("見出し 3", "maginalia.editor.setHeading3", "mg-h3"),
      entry("見出し 4", "maginalia.editor.setHeading4", "mg-h4"),
      entry("見出し 5", "maginalia.editor.setHeading5", "mg-h5"),
      entry("見出し 6", "maginalia.editor.setHeading6", "mg-h6")
    ] })
  ],
  [
    tool("コメント（書き出しには出ません）", "maginalia.authoring.toggleRetreat", "comment"),
    tool("ルビ…", "maginalia.authoring.insertRuby", "mg-ruby"),
    // PO 2026-12-25: the notes are one button with a list.
    list("注", "mg-note", [
      entry("注", "maginalia.authoring.insertNote", "mg-note"),
      entry("脚注", "maginalia.authoring.insertFootNote", "mg-footnote"),
      entry("頭注", "maginalia.authoring.insertHeadNote", "mg-headnote"),
      entry("注番号を入れて本文を書く", "maginalia.authoring.insertNumberedNote", "mg-note")
    ])
  ],
  [
    tool("太字", "maginalia.editor.toggleBold", "text-bold"),
    tool("強調（横書きは斜体、縦書きは傍点）", "maginalia.editor.toggleItalic", "text-italic"),
    tool("傍点", "maginalia.authoring.toggleBouten", "mg-bouten"),
    tool("打ち消し線", "maginalia.editor.toggleStrikethrough", "text-strikethrough"),
    tool("下線", "maginalia.editor.toggleUnderline", "text-underline"),
    tool("ハイライト", "maginalia.editor.toggleHighlight", "text-highlight")
  ],
  [
    list("引用者の記号", "mg-brackets", [
      entry("〔 〕で補う", "maginalia.authoring.insertSupplement", "mg-brackets"),
      entry("（ママ）を付ける", "maginalia.authoring.insertSic", "mg-sic"),
      entry("（傍点引用者）を付ける", "maginalia.authoring.insertEmphasisNote", "mg-bouten")
    ])
  ],
  [
    tool("字下げ（引用の段落）", "maginalia.editor.toggleBlockquote", "mg-indent", { menu: [
      entry("字下げ（引用の段落）", "maginalia.editor.toggleBlockquote", "mg-indent"),
      entry("本棚の引用を文中に入れる", "maginalia.quote.insertSelectedInline", "mg-quote"),
      entry("本棚の引用の一部を入れる…", "maginalia.quote.insertSelectedPart", "mg-quote"),
      entry("引用を文中と段落で切り替える", "maginalia.quote.toggleDisplay", "mg-quote")
    ] }),
    tool("本棚と Project をまとめて探す…", "maginalia.libraryIndex.search", "search")
  ],
  [
    tool("表…", "maginalia.editor.insertTable", "table", { table: true }),
    tool("画像…", "maginalia.editor.importImage", "image-add"),
    tool("リンク…", "maginalia.editor.insertExternalLink", "link"),
    tool("箇条書き", "maginalia.editor.toggleBulletList", "list-bulleted", { menu: [
      entry("箇条書き", "maginalia.editor.toggleBulletList", "list-bulleted"),
      entry("番号付きの箇条書き", "maginalia.editor.toggleNumberedList", "list-numbered"),
      entry("チェックリスト", "maginalia.editor.toggleChecklist", "check-box"),
      entry("区切り線", "maginalia.editor.insertHorizontalRule", "mg-rule")
    ] })
  ],
  [
    list("道具箱", "tools", [
      entry("半角にする", "maginalia.authoring.toHalfWidth", "mg-half-width"),
      entry("全角にする", "maginalia.authoring.toFullWidth", "mg-full-width"),
      entry("空行を削除", "maginalia.authoring.removeBlankLines", "mg-blank-lines"),
      entry("余分な空白をまとめる", "maginalia.authoring.collapseSpaces", "mg-collapse-spaces"),
      entry("行を結合", "maginalia.authoring.joinLines", "mg-join-lines"),
      entry("空白をすべて削除", "maginalia.authoring.removeSpaces", "mg-remove-spaces"),
      entry("和暦・西暦の換算…", "maginalia.notation.convertEra", "calendar")
    ])
  ]
];

/** Always behind ほか; what does not fit the width joins them. */
export const MORE_ENTRIES: readonly ToolEntry[] = [
  entry("文書へのリンク…", "maginalia.editor.insertInternalLink", "mg-link-page"),
  entry("この段落の字下げをやめる・戻す", "maginalia.authoring.toggleNoIndent", "mg-outdent")
];

const everyEntry: readonly { readonly command?: string; readonly icon: string }[] =
  [...TOOL_GROUPS.flat().flatMap((item) => [item, ...(item.menu ?? [])]), ...MORE_ENTRIES];
export const TOOL_ICONS: readonly string[] = [...new Set([...everyEntry.map((item) => item.icon), "more"])];
export const TOOL_COMMANDS: readonly string[] = [...new Set(everyEntry.flatMap((item) => item.command ?? []))];

/** What the bar is for: the panel that has the focus, the quotation or image the caret is on, or else writing. */
export type BarMode = "writing" | "quotation" | "image" | "panel";
export function barMode(panelFocused: boolean, context: Readonly<Record<string, unknown>>): BarMode {
  if (panelFocused) return "panel";
  if ((context["editor.mediaType"] ?? "none") !== "none") return "image";
  return context["editor.hasQuoteRef"] === true ? "quotation" : "writing";
}

/** How many groups' items fit: indexes of the items that go behind ほか. The last ones go first. */
export function overflowFrom(widths: readonly number[], room: number): number {
  let used = 0;
  for (const [index, width] of widths.entries()) {
    used += width;
    if (used > room) return index;
  }
  return widths.length;
}
