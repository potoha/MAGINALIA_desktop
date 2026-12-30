/** Writing record manifest (0.2.14, #76). Pure data. */
export const WRITING_STATS_CATEGORY = "執筆の記録";

export const WRITING_STATS_COMMANDS = Object.freeze([
  {
    id: "maginalia.writingStats.open",
    title: "執筆の記録を見る",
    description: "書いた文字数・消した文字数・作った Markdown・書き出した回数を、日ごとの濃淡（カレンダー）、グラフ、期間ごとの合計で見ます。称号も見られます。",
    keywords: ["stats", "statistics", "calendar", "heatmap", "dashboard", "記録", "統計", "文字数", "カレンダー", "グラフ", "称号", "執筆"]
  },
  {
    id: "maginalia.writingStats.openTitles",
    title: "称号を見る",
    description: "得た称号と、これからの称号の条件・進み具合を見ます。得た称号は 1 つ選んで掲げられます。",
    keywords: ["stats", "titles", "achievements", "milestones", "称号", "実績", "リワード", "記録"]
  },
  {
    id: "maginalia.writingStats.toggle",
    title: "執筆の記録をオン・オフ",
    description: "執筆の記録を取るかどうかを切り替えます。記録はこの PC の中だけに保存し、どこにも送りません。",
    keywords: ["stats", "record", "toggle", "記録", "統計", "オン", "オフ", "止める"]
  },
  {
    id: "maginalia.writingStats.toggleTitles",
    title: "執筆の記録の称号を表示・非表示",
    description: "称号を使うかどうかを切り替えます。非表示のあいだは、画面にも知らせにも称号を出しません。",
    keywords: ["stats", "titles", "milestones", "称号", "実績", "表示", "非表示", "記録"]
  },
  {
    id: "maginalia.writingStats.toggleNotices",
    title: "称号を得たときの知らせをオン・オフ",
    description: "称号を得たときに、画面の右下へ数秒だけ出る知らせを切り替えます。",
    keywords: ["stats", "titles", "notice", "toast", "称号", "実績", "知らせ", "通知", "オン", "オフ"]
  },
  {
    id: "maginalia.writingStats.clear",
    title: "執筆の記録を消す…",
    description: "これまでの執筆の記録（数字だけ）を消します。原稿は変わりません。",
    keywords: ["stats", "clear", "reset", "記録", "統計", "消す", "リセット"]
  }
] as const);
