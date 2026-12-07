/** Pre-export check manifest (0.2.9, #123). Pure data. */
export const PREFLIGHT_CATEGORY = "書き出し";

export const PREFLIGHT_COMMANDS = Object.freeze([
  {
    id: "maginalia.document.preflight",
    title: "書き出し前のチェック",
    description: "未解決の引用、中身のない注・閉じていない注、対応のない注番号、空のリンクをまとめて一覧にします。項目を選ぶとその場所へ移ります。",
    keywords: ["preflight", "check", "チェック", "確認", "出力前", "書き出し前", "未解決", "エラー"],
    when: "editor.hasDocument"
  }
] as const);
