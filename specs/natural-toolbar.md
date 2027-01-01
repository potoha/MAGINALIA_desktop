# natural の原稿ツールバー

- 機能の略称：NTB
- 対象：画面の形「natural」だけ。classic と「シンプル」の見た目は変えない。
- もと：PO の仕様「natural の原稿ツールバー」（2026-12-23 に並びを合意、2026-12-25 に追加の決定）
- 決め方の順：後の決定が先の決定に勝つ

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-NTB-01 置き場所 | 中央ペインの上部に浮かせる。位置は固定で、動かせない。分割しているときは編集している側の上に出す。ヘッダーの下の固定の段は無くした | 2026-12-26（PO） |
| D-NTB-10 中身の切り替え | 文字を書くとき（選択中も）はアイコンのツールバー。引用・画像の上では、その引用・画像の操作。パネルを使っているときは、そのパネルの操作 | 2026-12-26（PO。文字を書くとき以外は 2026-12-18 の設計どおり） |
| D-NTB-02 見出し | 本体を押すたびに 1 つ下がり、6 の次は本文。▾ で本文と見出し 1〜6 の一覧 | 2026-12-25（PO） |
| D-NTB-03 名前 | `>` は「字下げ（引用の段落）」、`%%` は「コメント」。別のコメント機能は作らない | 2026-12-25（PO） |
| D-NTB-04 注 | 注・脚注・頭注は「注▾」1 つにまとめる | 2026-12-25（PO） |
| D-NTB-05 道具箱 | 半角にする、全角にする、空行を削除、余分な空白をまとめる、行を結合、空白をすべて削除、和暦・西暦の換算 | 2026-12-25（PO） |
| D-NTB-06 横書き／縦書き | ツールバーに置かない。入口はメニュー「ファイル → 書き出し」 | 2026-12-25（PO） |
| D-NTB-07 空白をすべて削除 | 英単語どうしの間の空白は残す | 仮 |
| D-NTB-08 記法 | 下線は `<u>`、打ち消しは `~~`、ハイライトは `==` | 仮（仕様の推薦） |
| D-NTB-09 表の中身 | 見出しもマスも空で入れる | 仮（仕様の推薦） |

## 並び（文字を書くとき）

「│」は区切り、▾ は一覧。

`書式を消す │ H2 H3 見出し▾ │ コメント ルビ 注▾ │ 太字 強調 傍点 打ち消し 下線 ハイライト │ 引用者の記号▾ │ 字下げ▾ まとめて探す │ 表▾ 画像 リンク 箇条書き▾ │ 道具箱▾ │ ほか▾`

- 箇条書き▾：箇条書き、番号付き、チェックリスト、区切り線。
- 道具箱▾：半角にする、全角にする、空行を削除、余分な空白をまとめる、行を結合、空白をすべて削除、和暦・西暦の換算。
- ほか▾：文書へのリンク、段落の字下げをやめる・戻す、幅に入らないもの。

## 要件

### NTB-01 中央ペインに浮くバー
- 受け入れ条件：編集している文書の枠の上部に、中央ぞろえで浮いて出る。1 段で、枠からはみ出さず、本文に重ならない（本文はバーの下から始まる）。枠の幅に入らないものは後ろから「ほか」に入る。
  - 文字を書くとき：上の順に、区切り線つきでアイコンが並ぶ。どのボタンも、名前とショートカットをツールチップと読み上げ名で示す。戻す・やり直す・文字色・横書き/縦書きは無い。リンクの上もこの並びのまま（リンクを開くのは右クリック）。
  - 引用の上・画像の上：右クリックと同じ操作が、アイコンと名前で並ぶ。
  - パネルを使っているとき：そのパネルの主な操作が、アイコンと名前で並ぶ。同じ操作は、パネルの「操作 ▾」の先頭にもある。
  - 印刷ビューなどの読むだけの表示と設定では、バーは出ない。
  - Tab で入るのは 1 か所で、←→・Home・End で移る。classic は変わらない。
- 関連コード：`exo/natural/src/toolbar.ts`（`createToolbar`）、`exo/natural/src/toolbar-items.ts`（`TOOL_GROUPS`、`MORE_ENTRIES`、`barMode`、`overflowFrom`）
- テスト：`exo/natural/src/toolbar.test.ts`、`test/exo-natural-toolbar-smoke.mjs`（2027-01-01 PASS）、`test/exo-natural-dock-smoke.mjs`（2027-01-01 PASS）、`test/exo-natural-window-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：バーが枠の上部に浮いて本文に重ならないこと、ツールチップと読み上げ名、Tab と矢印の移動（画面で操作する）

### NTB-02 押したときの動き
- 受け入れ条件：どのボタンも登録済みのコマンドを実行し、パレットから実行したときと同じ編集になる。使えないボタンは薄く、押しても何も起きない。書式のボタンを押したあとも選択が残り、そのまま原稿に打てる。左右に並べているときは、編集している側に入る。
- 関連コード：`exo/natural/src/toolbar.ts`（`createToolbar`）、`renderer/core-commands.ts`（`toggleInline`）
- テスト：`renderer/core-commands.test.ts`、`test/exo-natural-toolbar-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：使えないボタンが何もしないこと、左右に並べたとき編集側に入ること（画面で操作する）

### NTB-03 新しい書式
- 受け入れ条件：打ち消し `~~`、下線 `<u>`、ハイライト `==` は、選んだ文を囲み、もう一度で外す。何行か選んだときは行ごとに付け、見出し・箇条書き・引用の印の中には入れない。コードの中や、表の何マスかにまたがるときは、何も変えずに理由を出す。チェックリストは、選んだ行に `- [ ] ` を付け、全部に付いていれば外す。区切り線は、前後に空行を入れて `---` を入れる（文書の頭ではプロパティと読まれないよう 1 行空ける）。書式を消す は、選んだ所にかかる太字・強調・打ち消し・下線・ハイライト・コードの印だけを外し、文字、リンク、引用、注、ルビ、傍点、コメント、見出しは変えない。どれも 1 回の元に戻すで戻り、コマンドパレットにもある。
- 関連コード：`features/text-format/shared/format.ts`（`toggleTextMark`、`clearFormatting`、`toggleChecklist`、`insertHorizontalRule`）、`features/text-format/renderer/register.ts`（`registerTextFormat`）
- テスト：`features/text-format/format.test.ts`、`test/exo-natural-toolbar-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：1 回の元に戻すで戻ること（画面で操作する）

### NTB-04 道具箱
- 受け入れ条件：選択が無いときは使えない（換算だけは選択なしでも使える）。選んだ所だけを変え、1 回の元に戻すで戻る。コード、引用の印、リンク先、注番号、行の頭の記号（見出し・箇条書き・引用）は変えない。
  - 全角にする：半角の英数字を全角にする（`ABC123` → `ＡＢＣ１２３`）。
  - 空行を削除：空の行と空白だけの行を取る。区切り線のすぐ上の空行は残す。
  - 余分な空白をまとめる：続いた空白を 1 つにし、行末の空白を取る。行の頭の空白（段落頭の全角の字下げ、箇条書きの段）は残す。
  - 行を結合：改行を取る。英単語どうしの間には空白を 1 つ入れる。見出し・箇条書きの項目・表・コメント・区切り線・引用の印だけの行はつなげない。
  - 空白をすべて削除：段落頭の字下げも含めて取る。英単語（半角の文字）どうしの間は残す（D-NTB-07）。
- 関連コード：`features/text-format/shared/toolbox.ts`（`toFullWidth`、`removeBlankLines`、`collapseSpaces`、`removeSpaces`、`joinLines`、`toHalfWidthSelection`）、`features/text-format/renderer/register.ts`（`registerTextFormat`）
- テスト：`features/text-format/format.test.ts`、`test/exo-natural-toolbar-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：選択が無いときに使えないこと、1 回の元に戻すで戻ること（画面で操作する）

### NTB-05 表の小窓
- 受け入れ条件：「表▾」を押すと、列と行の数字、8 × 8 のマス、「挿入」が出る。はじめは 3 × 3。行の数は見出しの行を含む。マスに乗ると数字が変わり、押すと入る。数字は 1〜20 列、2〜100 行で、外れると「挿入」が押せず、理由が 1 行で出る。文の途中でも前後に空行が入り、カーソルは左上のマスに入る。1 回の元に戻すで消える。表の中で実行したときは、その表の後ろに入る。矢印・Tab・Enter・Esc だけでも使える。引数なしの `maginalia.editor.insertTable` の結果は変わらない。
- 関連コード：`exo/natural/src/table-window.ts`（`openTableWindow`）、`exo/natural/src/table-size.ts`（`readTableSize`、`moveOnGrid`）、`renderer/markdown-table-commands.ts`（`insertEmptyTable`、`requestedTableSize`）、`renderer/main.ts`（`insertEmptyTable`）
- テスト：`renderer/markdown-table-commands.test.ts`、`exo/natural/src/toolbar.test.ts`、`test/exo-natural-toolbar-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：小窓の表示、マウスとキーボードの操作、1 回の元に戻すで消えること（画面で操作する）

### NTB-06 表を直接直す
- `specs/cm6-editor.md` の EDT-18 で作った（どの画面の形でも同じに動く）。
- 関連コード：`features/cm6-editor/renderer/table-editing.ts`（`tableEditing`）、`features/cm6-editor/renderer/table-preview.ts`（`tablePreview`）、`renderer/markdown-table-commands.ts`（`operateOnTable`）
- テスト：`renderer/markdown-table-commands.test.ts`、`features/cm6-editor/renderer/table-preview.test.ts`、`test/editor-table-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：Windows の実機と日本語入力ソフト（受け入れ条件は EDT-18。確認方法も同じ）

### NTB-07 新しい書式の書き出し
- 受け入れ条件：NTB-03 の記法が、PDF・プレビュー・DOCX・縦書き・書く画面（表のマスの中も）で同じ意味に見える。書く画面は、カーソルを置いた所だけ記号に戻る。`a == b`、`x==1`、コードの中、`<u>` 以外の HTML タグは文字のまま。引用の文にある `==` は飾りにならない。チェックの印と区切り線は文字数に数えない。`---`・`***`・`___` だけの行は、前に空行があれば区切り線になる。
- 関連コード：`features/export-pdf/shared/export-html.ts`（`renderExportDocumentHtml`）、`export-docx.ts`（`writeDocxWithPandoc`）、`features/cm6-editor/renderer/live-preview.ts`（`livePreviewDecorationsForTest`）、`features/manuscript-count/shared/count.ts`（`countManuscriptText`）
- テスト：`features/special-syntax/export.test.ts`、`export-docx.test.ts`（Pandoc がある PC だけ実行）、`features/cm6-editor/renderer/live-preview.test.ts`、`features/manuscript-count/count.test.ts`。NOT VERIFIED：引用の文の `==` が飾りにならないこと、見た目が 5 か所で同じこと（書き出して目で見る）

### NTB-08 「ファイル」パネルのボタン
- 受け入れ条件：新しい本文・メモ・フォルダー・名前を変更・ごみ箱へ移動は、パネルの上に 1 列のアイコンで並ぶ（名前はツールチップと読み上げ名）。Project を開く・Research Table に戻る などは、アイコンと名前の行にする。どれもマウスで届く。
- 関連コード：`exo/natural/src/file-tree.ts`（`createFileTree`）
- テスト：`test/exo-natural-toolbar-smoke.mjs`（2027-01-01 PASS）、`test/exo-natural-reach-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：アイコンの並びと名前（画面で目で見る）

## 要確認
- 実機（Windows・日本語 IME）は未確認。
