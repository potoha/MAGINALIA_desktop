/** Cross-Project Library Index manifest (0.2.15, #45): commands only. Pure data. */
export const LIBRARY_INDEX_FEATURE_ID = "maginalia.libraryIndex";
export const LIBRARY_INDEX_CATEGORY = "索引";

export const LIBRARY_INDEX_COMMANDS = Object.freeze([
  {
    id: "maginalia.libraryIndex.search",
    title: "ライブラリ索引で探す…",
    description: "本棚の本と引用、Workdesk に登録した Project と開いている Project の文書・引用の使用箇所・手で追加した参考文献・取り込んだ資料を、まとめて探します。title: author: year: isbn: url: quote: memo: page: project: で欄を絞れます。",
    keywords: ["library", "index", "search", "cross project", "索引", "横断", "検索", "探す", "本棚", "書名", "著者", "出版者", "発行年", "ISBN", "URL", "引用", "メモ", "ページ", "Project"],
    when: "true"
  },
  {
    id: "maginalia.libraryIndex.rebuild",
    title: "ライブラリ索引を作り直す",
    description: "索引を捨てて、本棚と Project のファイルから作り直します。索引は控えにすぎず、消えても元のファイルから作り直せます。",
    keywords: ["library", "index", "rebuild", "reindex", "索引", "作り直す", "再構築", "更新"],
    when: "true"
  }
] as const);
