/** Project excerpt manifest (0.2.10, #71 B): insert part of another Project document. Pure data. */
export const PROJECT_EXCERPT_CATEGORY = "Project";

export const PROJECT_EXCERPT_COMMANDS = Object.freeze([
  {
    id: "maginalia.project.insertExcerpt",
    title: "Project の文書の一部を挿入…",
    description: "同じ Project の別の文書を開かずに読み、選んだ範囲だけをカーソルの位置に固定の段落として写します。元の文書を後で直しても、写した文は変わりません。",
    keywords: ["excerpt", "partial", "static", "insert", "project", "一部", "部分", "抜粋", "挿入", "文書", "写す", "固定"],
    when: "editor.hasDocument && project.active"
  }
] as const);
