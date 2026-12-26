/** Document history manifest (#64). Pure data. */
export const DOCUMENT_HISTORY_CATEGORY = "履歴";
export const DOCUMENT_HISTORY_COMMAND_ID = "maginalia.documentHistory.open";

/** The history tree panel (#74): a press on a row, a fold, and older rows. */
export const HISTORY_TREE_JUMP_COMMAND_ID = "maginalia.historyTree.jump";
export const HISTORY_TREE_TOGGLE_COMMAND_ID = "maginalia.historyTree.toggle";
export const HISTORY_TREE_MORE_COMMAND_ID = "maginalia.historyTree.more";

export const DOCUMENT_HISTORY_COMMANDS = Object.freeze([
  {
    id: DOCUMENT_HISTORY_COMMAND_ID,
    title: "この文書の前の状態を見る…",
    description: "書いている間に自動で残した、この文書の前の状態を一覧で見ます。選んだ状態に戻せます。戻したあとで取り消すこともできます。",
    keywords: ["history", "restore", "version", "履歴", "前の状態", "戻す", "復元", "バックアップ"],
    when: "editor.hasDocument"
  }
] as const);
