/** Manifest of the read-only side view of another Project's document (MPV). Pure data. */
export const REFERENCE_VIEW_CATEGORY = "別の Project の文書";
export const REFERENCE_VIEW_OPEN_COMMAND_ID = "maginalia.referenceView.open";
/** Context key: the frame is on screen. */
export const REFERENCE_VIEW_OPEN_CONTEXT = "referenceView.open";

export const REFERENCE_VIEW_COMMANDS = Object.freeze([
  {
    id: REFERENCE_VIEW_OPEN_COMMAND_ID,
    title: "別の Project の文書を見る…",
    description: "Research Table に登録した別の Project の文書を、原稿の横に見るだけで開きます。今の原稿と Project はそのままです。",
    keywords: ["reference", "side", "read only", "another project", "Project", "別", "横", "並べる", "見るだけ", "同時に開く"]
  },
  {
    id: "maginalia.referenceView.reload",
    title: "横の文書を読み直す",
    description: "原稿の横に見ている文書を、保存されている今の中身で読み直します。",
    keywords: ["reload", "refresh", "reference", "横", "読み直す", "更新"],
    when: REFERENCE_VIEW_OPEN_CONTEXT
  },
  {
    id: "maginalia.referenceView.switchProject",
    title: "横の文書の Project に切り替える",
    description: "原稿の横に見ている文書の Project を開き、その文書を書けるようにします。今の原稿は保存されます。",
    keywords: ["switch", "project", "edit", "reference", "横", "切り替える", "編集"],
    when: REFERENCE_VIEW_OPEN_CONTEXT
  },
  {
    id: "maginalia.referenceView.close",
    title: "横の文書を閉じる",
    description: "原稿の横に見ている文書を閉じます。",
    keywords: ["close", "reference", "横", "閉じる"],
    when: REFERENCE_VIEW_OPEN_CONTEXT
  }
] as const satisfies readonly { readonly id: string; readonly title: string; readonly description: string; readonly keywords: readonly string[]; readonly when?: string }[]);
