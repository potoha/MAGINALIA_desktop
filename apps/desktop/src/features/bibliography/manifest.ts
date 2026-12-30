/** Project bibliography manifest (0.2.13, #57): check, correct and add reference-list entries. Pure data. */
export const BIBLIOGRAPHY_CATEGORY = "参考文献";

export const BIBLIOGRAPHY_COMMANDS = Object.freeze([
  {
    id: "maginalia.bibliography.check",
    title: "参考文献の不足を確かめる",
    description: "今の文書の引用の出典と、手で追加した参考文献のうち、題名・著者・出版者・発行年（Web は URL）が欠けているものを一覧にします。選ぶとその場で直せます。",
    keywords: ["bibliography", "references", "missing", "check", "参考文献", "文献", "不足", "欠け", "確認", "書誌"],
    when: "editor.hasDocument && project.active"
  },
  {
    id: "maginalia.bibliography.edit",
    title: "参考文献を見る・直す…",
    description: "今の文書の出典と手で追加した参考文献を一覧にし、書誌（題名・著者・出版者・発行年・URL）を直します。直した内容はこの Project にだけ保存し、Shelf は変えません。",
    keywords: ["bibliography", "references", "edit", "correct", "参考文献", "文献", "書誌", "直す", "修正", "編集"],
    when: "project.active"
  },
  {
    id: "maginalia.bibliography.addManual",
    title: "参考文献を手で追加…",
    description: "Shelf に無い文献を、この Project の参考文献として手で追加します。書き出しの参考文献の一覧に入ります。",
    keywords: ["bibliography", "references", "add", "manual", "参考文献", "文献", "追加", "手で", "手入力", "書誌"],
    when: "project.active"
  }
] as const);
