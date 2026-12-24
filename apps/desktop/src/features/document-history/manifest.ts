/** Document history manifest (#64). Pure data. */
export const DOCUMENT_HISTORY_CATEGORY = "履歴";
export const DOCUMENT_HISTORY_COMMAND_ID = "maginalia.documentHistory.open";

export const DOCUMENT_HISTORY_COMMANDS = Object.freeze([
  {
    id: DOCUMENT_HISTORY_COMMAND_ID,
    title: "この文書の前の状態を見る…",
    description: "書いている間に自動で残した、この文書の前の状態を一覧で見ます。選んだ状態に戻せます。戻したあとで取り消すこともできます。",
    keywords: ["history", "restore", "version", "履歴", "前の状態", "戻す", "復元", "バックアップ"],
    when: "editor.hasDocument"
  }
] as const);
