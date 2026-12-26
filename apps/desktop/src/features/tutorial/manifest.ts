/** Tutorial manifest (PO 2026-12-26). Pure data. Three levels are planned; only 基礎 exists. */
export const TUTORIAL_CATEGORY = "使い方";
export const TUTORIAL_OPEN = "maginalia.tutorial.open";
export const TUTORIAL_BASICS = "maginalia.tutorial.basics";
export const TUTORIAL_NEXT = "maginalia.tutorial.next";
export const TUTORIAL_BACK = "maginalia.tutorial.back";
export const TUTORIAL_DO_IT = "maginalia.tutorial.doIt";
export const TUTORIAL_CLOSE = "maginalia.tutorial.close";

export const TUTORIAL_COMMANDS = Object.freeze([
  {
    id: TUTORIAL_OPEN,
    title: "チュートリアルをえらぶ…",
    description: "初級・基礎・応用から、ためしたい段階をえらびます。",
    keywords: ["tutorial", "guide", "help", "チュートリアル", "練習", "使い方"]
  },
  {
    id: TUTORIAL_BASICS,
    title: "チュートリアル（基礎）を始める",
    description: "Project を作り、引用を入れて PDF にするまでを、実際に操作しながらたどります。",
    keywords: ["tutorial", "basics", "guide", "チュートリアル", "基礎", "練習"]
  },
  {
    id: TUTORIAL_NEXT,
    title: "チュートリアル: 次へ",
    description: "案内を次に進めます。",
    keywords: ["tutorial", "next", "チュートリアル"],
    when: "tutorial.active"
  },
  {
    id: TUTORIAL_BACK,
    title: "チュートリアル: 前にもどる",
    description: "案内を 1 つ前にもどします。書いた文章はそのままです。",
    keywords: ["tutorial", "back", "チュートリアル"],
    when: "tutorial.active"
  },
  {
    id: TUTORIAL_DO_IT,
    title: "チュートリアル: 代わりにやる",
    description: "今の案内の操作を、代わりに実行します。",
    keywords: ["tutorial", "do", "auto", "チュートリアル", "自動"],
    when: "tutorial.active"
  },
  {
    id: TUTORIAL_CLOSE,
    title: "チュートリアルを終わる",
    description: "案内を閉じます。作った Project と原稿は残ります。",
    keywords: ["tutorial", "close", "quit", "チュートリアル"],
    when: "tutorial.active"
  }
] as const);
