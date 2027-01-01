# 基本の編集

- 機能の略称：BED
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：表は EDT-18、見出しを 1 段ずつ下げるのは IUI-07、打ち消し・下線・ハイライト・書式を消す・区切り線・チェックリストは NTB-03、検索と置換は EDT-07・EDT-17。

## 要件

### BED-01 太字・斜体・コード
- 受け入れ条件：選んだ文を `**`・`*`・`` ` `` で囲み、もう一度で外す。選択が無いときは何も変えない。表の「|」をまたぐ選択、表の区切り行、ルビ・注・傍点の記法の片側だけを含む選択では、何も変えずに理由を出す。
- 関連コード：`renderer/markdown-commands.ts`（`toggleInline`）、`renderer/core-commands.ts`
- テスト：`renderer/markdown-commands.test.ts`、`renderer/core-commands.test.ts`

### BED-02 見出し 1〜6・本文にする
- 受け入れ条件：カーソルのある行（何行か選んだときはそのすべて）を、決まったレベルの見出し、または本文にする。行の文字は変えず、頭の記号だけを替える。
- 関連コード：`renderer/markdown-commands.ts`（`setBlockStyle`）
- テスト：`renderer/markdown-commands.test.ts`

### BED-03 箇条書き・番号付き・引用の段落
- 受け入れ条件：選んだ行の頭に `- `・`1. `・`> ` を付け、もう一度で外す。
- BED-02 と共通：文書の先頭のプロパティ、コードの囲みの中、表、コメントや引用の印だけの行には付けず、理由を出す。ファイルの先頭の BOM は残す。
- 関連コード：`renderer/markdown-commands.ts`（`toggleLinePrefix`）
- テスト：`renderer/markdown-commands.test.ts`

### BED-04 元に戻す単位と、書き換えてよいとき
- 受け入れ条件：どの編集コマンドも 1 回の元に戻すで戻る。書き換えるのは変わった所だけで、カーソルは同じ字の所に、選択は同じ言葉に残る。日本語の変換中は実行せず、そのことを伝える。コマンドの途中で文書が変わったら書き込まず、もう一度試すよう伝える。元に戻す・やり直しは Ctrl+Z・Ctrl+Y。取り消しの手順をあとまで残す決まりは DHI-08・DHI-09。
- 関連コード：`renderer/core-commands.ts`、`renderer/controller.ts`（`applyCommandEdit`）
- テスト：`renderer/core-commands.test.ts`

### BED-05 リンクを入れる
- 受け入れ条件：文書へのリンクは `[[文書|文字]]`、外部へのリンクは `[文字](https://)` の形で入る。選んだ文があれば、それが表示の文字になる。
- 関連コード：`renderer/markdown-commands.ts`（`insertLink`）
- テスト：`renderer/markdown-commands.test.ts`

### BED-06 画像を入れる
- 受け入れ条件：選ぶ窓、または原稿へのドラッグで、PNG・JPEG・WebP を Project の `assets/` に写し、原稿には Project の中の相対パスで入れる。ふだんは長い辺 1,600px までの WebP に縮め、撮影場所などの付加情報を落とす。設定で切ると元の形式のまま写す。元のファイルは変えない。同じ名前があれば別の名前にし、上書きしない。大きすぎるもの（25MB 超）、拡張子と中身が合わないもの、読めない形式では、ファイルも原稿も変えずに理由を出す。取り込みの間に原稿が変わったら、原稿には入れない。Project の文書を開いていないときは使えない。
- 関連コード：`project-assets.ts`（`importDroppedImageForOwner`、`checkedSourceImage`、`writeCollisionSafeAsset`）、`renderer/dropped-image.ts`（`importDroppedImageIntoDocument`）
- テスト：`project-assets.test.ts`、`renderer/dropped-image.test.ts`。NOT VERIFIED：選ぶ窓とドラッグの操作、断った理由が画面に出ること（実アプリで、画像と 25MB を超える画像を 1 つずつ、両方の方法で入れる）

### BED-07 文書のプロパティ
- 受け入れ条件：文書の先頭のプロパティ（front matter）の題名・種類・タグなどを、欄から直せる（classic。ほかの画面ではソースコードで直す）。書き換えるのは、値の変わった項目だけにする。ほかの項目、コメント、本文、改行の種類、BOM は 1 バイトも変えない（画像の揃えを変えたときは EDT-16）。先頭の見出し 1 が前の題名と同じときだけ、見出しも新しい題名にする。閉じていないプロパティや読めない YAML は書き換えない。ほかの項目に影響せずに直せない書き方（直す値を別の項目が参照している、全体を `{…}` で書いている、直す項目のキーと値の間にコメントがあるなど）では、何も変えずに、ソースコードで直すよう伝える。欄を直している間に原稿が変わったら、古い内容としてあつかい、別の文書や新しい内容の上には書かない。
- 関連コード：`renderer/document-properties.ts`（`readDocumentProperties`、`applyDocumentProperties`）、`renderer/properties-target.ts`（`ownsCurrentPropertiesTarget`、`shouldPreserveUnappliedPropertiesForm`）
- テスト：`renderer/document-properties.test.ts`、`renderer/properties-target.test.ts`

## 要確認
- 画像を選ぶ窓では GIF も選べるが、取り込みは GIF を断る（BED-06）。どちらに揃えるかは未決定。
- 画像の取り込みを断るときの知らせは、英語のまま。
