/** Number notation manifest (0.2.18). Pure data. */
export const NUMBER_NOTATION_CATEGORY = "表記";

export const NUMBER_NOTATION_COMMANDS = Object.freeze([
  {
    id: "maginalia.notation.kanjiToArabic",
    title: "漢数字を算用数字にする（1 件ずつ確認）",
    description: "漢数字（一九四五・二千九百八十）を算用数字（1945・2980）に、1 件ずつ確かめながら書き換えます。一般・統一のような熟語は除外辞書で飛ばし、一番・第一のようにどちらにも読めるものは尋ねます。選んだ範囲があればその中だけ。",
    keywords: ["number", "kanji", "arabic", "数字", "漢数字", "算用数字", "アラビア数字", "英数", "統一", "表記", "置換"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.notation.arabicToKanji",
    title: "算用数字を漢数字にする（1 件ずつ確認）",
    description: "算用数字（1945・2980）を漢数字に、1 件ずつ確かめながら書き換えます。位取り（一九四五）か命数（千九百四十五）を選べます。A4・COVID-19 のような記号の一部は触らず、日付や範囲は尋ねます。",
    keywords: ["number", "kanji", "arabic", "数字", "漢数字", "算用数字", "アラビア数字", "英数", "統一", "縦書き", "表記"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.notation.unifyKanji",
    title: "漢数字の書き方を揃える（二九八〇／二千九百八十）",
    description: "漢数字の書き方を、位取り（二九八〇）か命数（二千九百八十）のどちらかに揃えます。1 件ずつ確かめるか、確かな箇所はまとめて置き換えられます。",
    keywords: ["number", "kanji", "数字", "漢数字", "位取り", "命数", "十百千", "統一", "揃える", "表記"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.notation.unifyWidth",
    title: "英数字の半角・全角を揃える",
    description: "英字と数字の半角・全角を揃えます。すべて半角／n 字まで半角（長いものは全角）／n 字まで全角（長いものは半角）／すべて全角 の 4 段階。既定は n = 2。",
    keywords: ["width", "halfwidth", "fullwidth", "半角", "全角", "英字", "英数", "数字", "統一", "揃える", "表記"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.notation.convertEra",
    title: "和暦・西暦を換算（この箇所）",
    description: "カーソルの位置にある「昭和20年」や「1945年」を、西暦・和暦に換算します。その 1 か所だけを書き換えます（一括変換はしません）。右クリックのメニューからも使えます。",
    keywords: ["era", "wareki", "calendar", "和暦", "西暦", "元号", "年号", "換算", "昭和", "平成", "令和", "明治", "大正"],
    when: "editor.hasDocument"
  },
  {
    id: "maginalia.notation.editDictionary",
    title: "数字の除外辞書を編集",
    description: "漢数字を算用数字にするときに飛ばす語（除外）と、尋ねる語を編集します。組み込みの語は「-一度」のように先頭に - を付けると外せます。",
    keywords: ["dictionary", "blacklist", "辞書", "除外", "ブラックリスト", "熟語", "数字", "漢数字"]
  }
] as const);

export const NUMBER_NOTATION_MENU = Object.freeze([
  { id: "notation.menu.caret.era", location: "editor.caret", command: "maginalia.notation.convertEra", group: "notation", order: 10 },
  { id: "notation.menu.selection.era", location: "editor.selection", command: "maginalia.notation.convertEra", group: "notation", order: 10 }
] as const);
