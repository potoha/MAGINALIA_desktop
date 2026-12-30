/** Citation uses manifest (0.2.12, #46): where a quotation is used, and the Project's citations by source. Pure data. */
export const CITATION_USES_CATEGORY = "引用";

export const CITATION_USES_COMMANDS = Object.freeze([
  {
    id: "maginalia.citations.findUses",
    title: "この引用を使っている文書を探す",
    description: "カーソルのある引用（QuoteRef）が、この Project のどの文書のどこで使われているかを一覧にします。選ぶとその場所を開きます。",
    keywords: ["citation", "cited by", "uses", "find", "引用", "使用箇所", "使っている", "参照", "どこ", "探す"],
    when: "editor.hasDocument && project.active"
  },
  {
    id: "maginalia.citations.list",
    title: "Project の引用一覧（出典ごと）",
    description: "この Project の全文書の引用を出典ごとにまとめて一覧にします。Shelf に見つからない引用や読めなかった文書も、消さずに表示します。選ぶとその場所を開きます。",
    keywords: ["citations", "sources", "bibliography", "list", "引用", "一覧", "出典", "文献", "参考文献", "使用箇所"],
    when: "project.active"
  }
] as const);

export const CITATION_USES_MENU = Object.freeze([
  { id: "citation-uses.menu.quote-ref.find", location: "editor.quote-ref", command: "maginalia.citations.findUses", group: "citation", order: 30 }
] as const);
