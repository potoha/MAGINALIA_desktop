/** Manuscript counter manifest (PO 2026-12-18). Pure data. */
export const MANUSCRIPT_COUNT_CATEGORY = "文書";
export const MANUSCRIPT_COUNT_OPEN = "maginalia.manuscriptCount.open";
export const MANUSCRIPT_COUNT_PAGES = "maginalia.manuscriptCount.countPages";

export const MANUSCRIPT_COUNT_COMMANDS = Object.freeze([
  {
    id: MANUSCRIPT_COUNT_OPEN,
    title: "文字数の内訳を見る",
    description: "このファイルとプロジェクトの文字数、原稿用紙の枚数、印刷したときのページ数を見ます。",
    keywords: ["count", "characters", "pages", "文字数", "字数", "原稿用紙", "ページ数", "枚数"]
  },
  {
    id: MANUSCRIPT_COUNT_PAGES,
    title: "ページ数を数える",
    description: "今の書き出し設定で組版して、印刷したときのページ数を数えます。ファイルには何も書きません。",
    keywords: ["pages", "count", "layout", "ページ数", "印刷", "組版"]
  }
] as const);
