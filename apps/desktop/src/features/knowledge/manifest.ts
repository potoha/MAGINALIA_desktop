/** Knowledge importer manifest (0.2.4, #48): module id and commands. Pure data. */
export const KNOWLEDGE_FEATURE_ID = "maginalia.knowledge";
export const KNOWLEDGE_COMMAND_CATEGORY = "資料";

export const KNOWLEDGE_COMMANDS = Object.freeze([
  {
    id: "maginalia.knowledge.open",
    title: "取り込んだ資料を開く",
    description: "このプロジェクトに取り込んだ資料（Markdown・DOCX・PDF・画像）の一覧と検索を開きます。",
    keywords: ["knowledge", "import", "library", "資料", "文献", "一覧"]
  },
  {
    id: "maginalia.knowledge.import",
    title: "資料を取り込む…",
    description: "Markdown・DOCX・PDF（スキャンを含む）・画像（PNG・JPEG）を選んで、このプロジェクトに取り込みます。画像のページは文字認識（OCR）の部品があれば文字にします。元のファイルは変更しません。",
    keywords: ["knowledge", "import", "docx", "pdf", "markdown", "image", "scan", "ocr", "資料", "取り込み", "インポート", "画像", "スキャン"]
  },
  {
    id: "maginalia.knowledge.search",
    title: "取り込んだ資料を検索",
    description: "取り込んだ資料の本文を検索します。",
    keywords: ["knowledge", "search", "find", "資料", "検索"]
  },
  {
    id: "maginalia.knowledge.ocr",
    title: "資料の文字認識をやり直す（OCR）",
    description: "取り込んだ資料のうち、文字認識を待っているページ（部品が無かった・失敗した）をもう一度読みます。元のファイルと、読めなかったときの今の内容は変えません。",
    keywords: ["ocr", "scan", "recognize", "文字認識", "スキャン", "やり直す", "資料", "画像"]
  }
] as const);
