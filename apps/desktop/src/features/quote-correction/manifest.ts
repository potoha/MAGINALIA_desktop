/** Quotation correction manifest (#174): reach the place where a wrong quotation is corrected. Pure data. */
export const QUOTE_CORRECTION_CATEGORY = "引用";

const DESCRIPTION = "引用文・ページ・メモの誤りを、引用のもとの記録で直します。Reviewer で確認した引用は Reviewer のその引用を開き、それ以外の引用はその場で直します。原稿の引用には自動で反映されます。";

export const QUOTE_CORRECTION_COMMANDS = Object.freeze([
  {
    id: "maginalia.quote.correctAtCursor",
    title: "この引用の誤りを直す…",
    description: `${DESCRIPTION}カーソルのある引用が対象です。`,
    keywords: ["correct", "fix", "edit", "quote", "引用", "誤り", "直す", "修正", "訂正", "誤字", "ページ"],
    when: "editor.hasQuoteRef"
  },
  {
    id: "maginalia.shelf.correctSelected",
    title: "本棚で選んだ引用の誤りを直す…",
    description: `${DESCRIPTION}本棚で選んだ引用が対象です。`,
    keywords: ["correct", "fix", "edit", "shelf", "quote", "本棚", "引用", "誤り", "直す", "修正", "訂正", "誤字"],
    when: "shelf.resultSelected"
  }
] as const);

export const QUOTE_CORRECTION_MENU = Object.freeze([
  { id: "quote-correction.menu.quote-ref.correct", location: "editor.quote-ref", command: "maginalia.quote.correctAtCursor", group: "quote", order: 30 }
] as const);
