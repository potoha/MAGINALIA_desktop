/** Notion link manifest (Notion / コトバコ): palette commands. Pure data. Readings include romaji (torikomi …). */
export const NOTION_LINK_CATEGORY = "Notion";

export const NOTION_LINK_COMMANDS = Object.freeze([
  {
    id: "maginalia.notion.import",
    title: "Notion から引用を取り込む…",
    description: "Notion のデータベース（コトバコの Kindle 引用など）から、引用とメモを出典つきで Private Shelf に取り込みます。取り込み済みのものは二重に入れません。",
    keywords: ["notion", "kotobako", "kindle", "import", "ノーション", "コトバコ", "ことばこ", "キンドル", "取り込む", "取り込み", "とりこみ", "torikomi", "引用", "いんよう", "inyou", "メモ", "Shelf", "本棚"]
  },
  {
    id: "maginalia.notion.connect",
    title: "Notion の合鍵を設定…",
    description: "Notion の「インテグレーション」で作った合鍵（シークレット）を登録します。合鍵はこのパソコンの暗号化機能でしまい、画面やログには出しません。",
    keywords: ["notion", "token", "secret", "integration", "connect", "ノーション", "合鍵", "あいかぎ", "aikagi", "接続", "連携", "れんけい", "renkei", "設定", "せってい"]
  },
  {
    id: "maginalia.notion.disconnect",
    title: "Notion の合鍵を外す…",
    description: "登録した Notion の合鍵をこのパソコンから消します。取り込んだ引用は消えません。",
    keywords: ["notion", "disconnect", "remove", "token", "ノーション", "合鍵", "あいかぎ", "aikagi", "外す", "はずす", "解除", "かいじょ"]
  }
] as const);

/** Romaji readings for the palette's reading table (renderer/command-readings.ts once it lands). */
export const NOTION_LINK_READINGS = Object.freeze({
  "maginalia.notion.import": ["notion kara inyou wo torikomu", "kotobako", "torikomi"],
  "maginalia.notion.connect": ["notion no aikagi wo settei", "notion renkei"],
  "maginalia.notion.disconnect": ["notion no aikagi wo hazusu"]
} as const);
