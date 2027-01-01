# 章番号とアウトラインでの移動

- 機能の略称：CHO（要件 ID の接頭辞）
- 依頼：Product Owner、2026-12-26。「アウトラインによる自動章番号の振り分け。`# タイトル`、`## 1`、`### 1-1`、`#### 1-1-1`。`-` `,` `.` を選べるようにし、章番号は `>>` でエスケープする。見出しセクションや字下げされるパラグラフで子を全て選択して、ドラッグで移動できるようにする」

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-CHO-01 番号の付き方 | `#` は題で番号なし。`##` が 1、`###` が 1-1、`####` が 1-1-1。区切りは `-`（既定）`,` `.` | 2026-12-26（PO） |
| D-CHO-02 番号なし | `## >> はじめに` のように `>>` を付ける。その下の見出しにも付かない | 2026-12-26（PO。下の見出しの扱いはエージェント案、要確認） |
| D-CHO-03 原稿は変えない | 番号は画面と書き出しに出すだけで、Markdown には書かない | 2026-12-26（エージェント案） |
| D-CHO-04 既定 | 章番号はオン。書き出しの設定で切れる | 2026-12-26（エージェント案、要確認） |
| D-CHO-05 番号を付けない見出し | 「注」「参考文献」などの見出しには付けない。`第1章`、`1. ` のように手で番号を書いた見出しには重ねて付けない（番号は数える） | 2026-12-26（エージェント案、要確認） |
| D-CHO-06 飛ばした階層 | `##` の下にいきなり `####` があるときは、間を 1 と数える（1-1-1） | 2026-12-26（エージェント案、要確認） |
| D-CHO-07 動かすまとまり | 見出しは下の節と本文すべて、箇条書きは下の階層の項目、段落・引用・表・コードはそのまとまり。見出しの階層（`#` の数）は変えない | 2026-12-26（エージェント案、要確認） |

## 要件

### CHO-01 章番号
- 受け入れ条件：ライブプレビュー、「見出し」パネル、プレビュー、印刷ビュー、PDF、DOCX に同じ番号が出る。番号と題の間は全角の空き。ファイルは変わらない。`>>` はどこにも印刷されず、文字数にも数えない。章番号も文字数に数えない。ソースコードモードとライブプレビューのオフでは原文のまま。
- 設定（「書き出し」）：`maginalia.export.heading-numbers`「章番号を付ける」、`maginalia.export.heading-number-separator`「章番号の区切り」。書き出しのプリセットにも入る。
- コマンド：`maginalia.editor.toggleHeadingNumbers`、`maginalia.editor.cycleHeadingNumberSeparator`、`maginalia.editor.toggleHeadingUnnumbered`（見出しの右クリックにも出る）。
- 関連コード：`features/chapter-outline/shared/numbering.ts`（`headingNumbers`、`headingLines`、`parseHeadingMark`）、`features/chapter-outline/shared/export-numbering.ts`（`numberExportHeadings`）、`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）、`export-docx.ts`（`numberExportHeadings`）、`features/cm6-editor/renderer/live-preview.ts`（`ChapterNumberWidget`）、`renderer/exo-ui-state.ts`（`headingsOf`）、`features/chapter-outline/renderer/register.ts`（`registerChapterOutline`）、`features/chapter-outline/manifest.ts`（`CHAPTER_OUTLINE_COMMANDS`、`CHAPTER_OUTLINE_MENU`）
- テスト：`features/chapter-outline/chapter-outline.test.ts`、`test/chapter-outline-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：DOCX に同じ番号が出ること、章番号を文字数に数えないこと、ソースコードモードとライブプレビューのオフで原文のままになること、書き出しのプリセットに章番号の設定が入ること

### CHO-02 子ごと選んで移す
- 受け入れ条件（マウス）：書く画面でまとまりにマウスを載せると、左の余白につまみ `⠿` が出る。押すと下の階層ごと選ぶ。ドラッグすると行き先に線が出て、離すと移る。Esc でやめる。窓の上下の端に寄せると原稿が送られる。元に戻す 1 回で戻る。
- 行き先：見出しの節は、ほかの見出しの手前か文書の最後。箇条書きの項目は、ほかの項目の前後（移った先の字下げに合わせる）か、まとまりの手前。段落などは、まとまりの手前か文書の最後。front matter より上には行かない。
- コマンド：`maginalia.editor.selectOutlineUnit`、`moveOutlineUnitUp`、`moveOutlineUnitDown`（カーソル位置のまとまりを、同じ親の中で 1 つ入れ替える）。右クリックにも出る。
- 守り：表を含むまとまりを移しても、表は崩れない。
- 関連コード：`features/chapter-outline/shared/outline-units.ts`（`outlineUnits`、`dropPlaces`、`moveUnit`、`moveUnitBy`）、`features/cm6-editor/renderer/outline-drag.ts`（`outlineDrag`、`selectOutlineUnit`、`moveOutlineUnit`）、`features/chapter-outline/renderer/register.ts`（`registerChapterOutline`）
- テスト：`features/chapter-outline/chapter-outline.test.ts`、`test/chapter-outline-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：Esc でやめること、窓の上下の端で原稿が送られること、移動と選択のコマンドが右クリックに出ること

## 既知の制限
- 同期ブロックの中の見出しは、書く画面の番号に数えない（書き出しでは本文として数える）。そのため、同期ブロックに見出しがあると、書く画面と仕上がりの番号がずれる。
- ドラッグは書く画面だけ。「見出し」パネルの中でのドラッグはまだ無い。
- `>>` は、ほかの Markdown アプリでは文字として見える。
- Windows の実機と日本語入力は NOT VERIFIED。
