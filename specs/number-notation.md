# 数字表記の統一（number-notation）

- 機能の略称：NUM（要件 ID の接頭辞）
- 追加バージョン：v0.2.18
- 計画：PO 指示 2026-12-08「英数統一機能（熟語の漢数字を避けるためにひとつずつ置換（must)、辞書によるブラックリスト機能、また一番良いと1番目のようなどちらでも成立するものは尋ねる）／漢数字記法統一機能（二九八〇,二千九百八十）／和暦換算機能（昭和20⇔1945）」「英語は半角全角の統一を4段階（全て半角、n桁まで半角、n桁まで全角、全て全角、デフォルトは n=2）」「和暦換算はコンテキストメニューからで一括変換はしないでください」。MAGINALIA_IDE `plan/31` に 0.2.18 の行は無い（plan への書き戻しは PC で）。
- 実装ブランチ：`claude/project-thread-b6as3q`（PR #168 の上に積む）
- 範囲外：UI の作り込み（PO 方針：最後に刷新。今はパレットと右クリックから使えればよい）、大字（壱・弐・拾）、漢数字の小数（三・一四 の読み取り）、和暦の略記（S20・H元）、慶長より前の元号。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-NUM-01 1 件ずつ | 漢数字⇔算用数字は、まとめて置き換えるボタンを出さない（PO の must）。1 件ずつ確かめ、答えるたびにその場で 1 回の編集として書く（元に戻すで 1 件ずつ戻る）。漢数字の書き方・半角全角は「残りの確かな箇所をまとめて」を出す（尋ねる箇所はその後も 1 件ずつ）。 | 2026-12-08（PO 指示とエージェント案） |
| D-NUM-02 除外と尋ねる | 除外辞書（一般・統一・七五三…）に重なる箇所は出さない。尋ねる辞書（一番・一度・第一…）に重なる箇所と、後ろに単位（年・人・番目…）の無い箇所は「尋ねる」として出し、既定の答えを「そのまま」にする。単位が辞書の語より先まで続くとき（一番目）は普通の箇所。辞書はユーザーが足せる（その場で「除外辞書に入れて飛ばす」、パレット「数字の除外辞書を編集」）。組み込みの語は「-一度」で外せる。保存はこの PC の localStorage（`maginalia.numberNotation.dictionary.v1`）。 | 2026-12-08（エージェント案） |
| D-NUM-03 和暦 | 右クリック（とパレット）から、カーソルの 1 か所だけ（PO 2026-12-08）。書き換え方は「換算後だけ」「換算後（元）」「元（換算後）」から選ぶ。改元の年（1989 など）は月日で決まらなければ両方を出して選ばせる。明治5年以前は旧暦なので注記を出す。漢数字で書かれた年は漢数字で返す（和暦の年は命数、西暦は位取り）。 | 2026-12-08（PO 指示とエージェント案） |
| D-NUM-04 n の数え方と向き | 半角全角の n は英字と数字の字数。ハイフン・ピリオドでつながったもの（COVID-19）は 1 語として数え、つなぎの記号は数えない。「n 字まで半角」は n 字までが半角で長いものが全角、「n 字まで全角」はその逆。既定の揃え方は「n 字まで全角」。 | 2026-12-08（PO 確認「問題なし」） |
| D-NUM-05 触らない所 | 前付け、コード、HTML コメント（QuoteRef などの印）、リンク先、脚注ラベル、URL、番号付きリストの番号、HTML タグ、見出しの属性は書き換えない。選んだ範囲があればその中だけ。 | 2026-12-08（エージェント案） |

## 要件

### NUM-01 漢数字 → 算用数字（1 件ずつ）
- 受け入れ条件：パレット「漢数字を算用数字にする（1 件ずつ確認）」。万・億の書き方（残す 2万5000／すべて数字 25000）を選んで始める。箇所ごとに前後の文と置き換え後を見せ、「「1」にする」「そのまま」「この語を除外辞書に入れて飛ばす」「やめる」で答える。終わりに置き換え・そのまま・除外の件数を出す。
- 関連コード：`features/number-notation/shared/candidates.ts`（`planKanjiToArabic`）、`features/number-notation/renderer/register.ts`（`registerNumberNotation`）、`features/number-notation/renderer/dialogs.ts`（`ReviewDialog`）
- テスト：`features/number-notation/number-notation.test.ts`、`test/number-notation-smoke.mjs`（`npm run smoke:number-notation`。今回は未実行）。NOT VERIFIED：1 件ずつの画面と 4 つの答え、終わりの件数（smoke を実行するか、アプリで操作する）

### NUM-02 除外辞書と尋ねる語
- 受け入れ条件：D-NUM-02 のとおり。「一般に」の一は出ない。「一番よい」は尋ね、「一番目」は普通に出る。「除外辞書に入れて飛ばす」で入れた語は保存され、その後の同じ語も飛ばす。パレット「数字の除外辞書を編集」で 1 行 1 語に編集できる。
- 関連コード：`features/number-notation/shared/dictionary.ts`（`BUILTIN_EXCLUDE`、`BUILTIN_ASK`、`effectiveDictionary`、`restoreUserDictionary`、`parseDictionaryLines`）、`features/number-notation/shared/candidates.ts`（`planKanjiToArabic`）、`features/number-notation/renderer/register.ts`（`DICTIONARY_STORAGE_KEY`）
- テスト：`features/number-notation/number-notation.test.ts`、`test/number-notation-smoke.mjs`（今回は未実行）。NOT VERIFIED：「除外辞書に入れて飛ばす」の語の保存と、辞書の編集画面（smoke を実行するか、アプリで操作する）

### NUM-03 算用数字 → 漢数字（1 件ずつ）
- 受け入れ条件：位取り（一九四五）か命数（千九百四十五）を選ぶ。A4・COVID-19 のように英字とつながった数字は出さない。2024/01/01 のように記号でつながった数字は尋ねる。位取りは書かれた桁をそのまま写す（01 → 〇一）。小数は「三・五」。
- 関連コード：`features/number-notation/shared/candidates.ts`（`planArabicToKanji`）、`features/number-notation/renderer/register.ts`（`registerNumberNotation`）
- テスト：`features/number-notation/number-notation.test.ts`。NOT VERIFIED：A4 などを出さない画面の一覧と、位取り・命数を選ぶ画面（アプリで操作する）

### NUM-04 漢数字の書き方を揃える
- 受け入れ条件：位取り（二九八〇）か命数（二千九百八十）に揃える。一桁（一・三）はどちらでも同じなので出さない。書き方の崩れた漢数字（二千九百八〇）は数として読まずに出さない。除外・尋ねるは NUM-02 と同じ。
- 関連コード：`features/number-notation/shared/candidates.ts`（`planUnifyKanji`）、`features/number-notation/shared/kanji-number.ts`（`parseKanjiNumber`）
- テスト：`features/number-notation/number-notation.test.ts`、`test/number-notation-smoke.mjs`（今回は未実行）

### NUM-05 和暦・西暦の換算（この箇所）
- 受け入れ条件：右クリックのメニュー（カーソルでも選択でも）とパレットに「和暦・西暦を換算（この箇所）」。カーソルの「昭和20年」「1945年」「西暦1945年」「昭和二十年」を見つけ、D-NUM-03 の 3 つの形から選ぶ。見つからなければその旨を出して何もしない。一括の換算は無い。慶長〜令和（文化・天和など普通の語と同じ字の元号は「年」が要る）。
- 関連コード：`features/number-notation/shared/era.ts`（`findEraConversion`、`ERAS`）、`features/number-notation/renderer/register.ts`（`registerNumberNotation`）、`features/number-notation/manifest.ts`（`NUMBER_NOTATION_MENU`）
- テスト：`features/number-notation/number-notation.test.ts`、`test/number-notation-smoke.mjs`（今回は未実行）。NOT VERIFIED：右クリックのメニューからの実行と、見つからないときの表示（smoke を実行するか、アプリで操作する）

### NUM-06 英数字の半角・全角を揃える
- 受け入れ条件：すべて半角／n 字まで半角（長いものは全角）／n 字まで全角（長いものは半角）／すべて全角。n の既定は 2（1〜20）。対象は「英字と数字」か「英字を含む語だけ」。最後に選んだ値を覚える。
- 関連コード：`features/number-notation/shared/candidates.ts`（`planWidth`、`targetWidth`、`DEFAULT_WIDTH_N`）、`features/number-notation/renderer/register.ts`（`OPTIONS_STORAGE_KEY`）
- テスト：`features/number-notation/number-notation.test.ts`、`test/number-notation-smoke.mjs`（今回は未実行）。NOT VERIFIED：n の範囲（1〜20）と、最後に選んだ値を覚えること（アプリで 2 回開いて確かめる）

## 要確認
- 組み込みの除外・尋ねる辞書の中身は仮。実際の原稿で多すぎ・少なすぎを確かめたい。
