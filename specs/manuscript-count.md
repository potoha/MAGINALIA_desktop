# 文字数カウンタ：文字数・原稿用紙・ページ数・プロジェクトの合計

- 機能の略称：MSC
- 仕様の出どころ：PO 2026-12-18 確定（数え方）、PO 2026-12-25 依頼（フッターに出す）
- 置き場所：`apps/desktop/src/features/manuscript-count/`。数えるのは core だけで、exo は `ExoUiSnapshot.manuscriptCountParts`（exo protocol 1.5）を描くだけ。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-MSC-01 数える字 | 見た目の 1 字を 1 字と数える（執筆の記録と同じ）。空白・改行・Markdown の記号・ルビの読み・`%%`・HTML コメント・画像・出典の表記・参考文献の一覧は数えない | 2026-12-18（PO） |
| D-MSC-02 主の数 | 本文＋引用。文中の引用は「」の 2 字も数える。注は内訳だけに出す | 2026-12-18（PO） |
| D-MSC-03 原稿用紙 | 20 字×20 行に書いたときの枚数（行取り）。段落の頭は 1 字下げる。設定は作らない | 2026-12-18（PO） |
| D-MSC-04 ページ数 | 書き出しエンジン（Vivliostyle）が組んだ数だけ。自動では組版しない | 2026-12-18（PO） |
| D-MSC-05 プロジェクト | メモを除く合計。同期ブロックは展開しない（元のファイルで数える）。Research Table そのもののファイルには合計を出さない | 2026-12-18（PO） |
| D-MSC-06 classic の場所 | 仕様の案の `#document-status` の隣は、閉じたメニューの中で見えないため、「書く／プレビュー」の並びの右に置く | 2026-12-25（エージェント案、要確認） |

## 要件

### MSC-01 このファイルの文字数と原稿用紙
- 受け入れ条件：打ち終わって 0.3 秒で変わる。引用は印か本棚が変わったときだけ調べ直す。同期ブロックは展開して数える。書き出しの HTML の字数と一致する。
- 関連コード：`features/manuscript-count/shared/count.ts`（`countManuscriptText`、`addQuotes`、`genkoSheets`）、`features/manuscript-count/renderer/service.ts`（`createManuscriptCountService`）、`renderer/main.ts`（`registerManuscriptCount`）
- テスト：`features/manuscript-count/count.test.ts`、`features/manuscript-count/service.test.ts`、`test/manuscript-count-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：実物の同期ブロックを展開して数えること（自動テストは展開の代役を使う）

### MSC-02 ページ数
- 受け入れ条件：印刷ビューを開いたとき、PDF を書き出したとき、「ページ数を数える」（`maginalia.manuscriptCount.countPages`、フッターのページ数を押す）のときだけ分かる。印刷ビューと同じ数になる。原稿・書き出し設定・引用・同期ブロックの子が変わったら薄く出す。数え終わったら組版用の枠を捨てる。
- 関連コード：`features/manuscript-count/renderer/service.ts`（`countPages`、`pagesKnown`）、`features/manuscript-count/renderer/measure-pages.ts`（`measurePages`）、`features/manuscript-count/manifest.ts`（`MANUSCRIPT_COUNT_PAGES`）、`renderer/main.ts`（`pagesKnown`、`reportExportedPages`）
- テスト：`features/manuscript-count/service.test.ts`、`test/manuscript-count-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：PDF を書き出したときにページ数が分かること、引用だけが変わったときに薄くなること

### MSC-03 プロジェクトの合計
- 受け入れ条件：main が数え、パスは renderer に渡さない。変わっていないファイルは読み直さない。開いているファイルは今の内容で数える。引用を調べられないときは本文だけ数え、そのことを内訳に出す。
- 関連コード：`features/manuscript-count/main/project-count.ts`（`createProjectCounter`、`registerManuscriptCountMain`）、`features/manuscript-count/renderer/service.ts`（`createManuscriptCountService`）
- テスト：`features/manuscript-count/project-count.test.ts`、`features/manuscript-count/service.test.ts`。NOT VERIFIED：返す値にパスが含まれないこと（型で決めているだけで、確かめるテストは無い）、内訳に「一部の引用を数えられませんでした」と出ること

### MSC-04 内訳
- 受け入れ条件：「文字数の内訳を見る」（`maginalia.manuscriptCount.open`、フッターの数字を押す）で、本文・引用・注・原稿用紙の行・ページ・種類ごとの字数が出る。
- 関連コード：`features/manuscript-count/renderer/count-dialog.ts`（`openCountDialog`）、`features/manuscript-count/renderer/register.ts`（`registerManuscriptCount`）、`features/manuscript-count/shared/snapshot.ts`（`countParts`）
- テスト：`test/manuscript-count-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：実機の画面で内訳の全項目（原稿用紙の行、種類ごとの字数）が出ること

## 確認

Windows の実機は未確認。
