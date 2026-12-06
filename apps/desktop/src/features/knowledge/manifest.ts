/** Knowledge importer manifest (0.2.4, #48): module id and commands. Pure data. */
export const KNOWLEDGE_FEATURE_ID = "maginalia.knowledge";
export const KNOWLEDGE_COMMAND_CATEGORY = "資料";

export const KNOWLEDGE_COMMANDS = Object.freeze([
  {
    id: "maginalia.knowledge.open",
    title: "取り込んだ資料を開く",
    description: "このプロジェクトに取り込んだ資料（Markdown・DOCX・PDF）の一覧と検索を開きます。",
    keywords: ["knowledge", "import", "library", "資料", "文献", "一覧"]
  },
  {
    id: "maginalia.knowledge.import",
    title: "資料を取り込む…",
    description: "Markdown・DOCX・文字の入った PDF を選んで、このプロジェクトに取り込みます。元のファイルは変更しません。",
    keywords: ["knowledge", "import", "docx", "pdf", "markdown", "資料", "取り込み", "インポート"]
  },
  {
    id: "maginalia.knowledge.search",
    title: "取り込んだ資料を検索",
    description: "取り込んだ資料の本文を検索します。",
    keywords: ["knowledge", "search", "find", "資料", "検索"]
  }
] as const);
