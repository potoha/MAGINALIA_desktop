# 書き出し（Markdown・PDF・Word）

- 機能の略称：OUT
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：余白・書体・段組・プリセットは EXP、画面での見え方は PRV、記法ごとの出方は SYN・NTB-07、失敗の文言は FIX-02。

## 要件

### OUT-01 押したときの原稿で書き出す
- 受け入れ条件：押したときの本文と設定を写し取り、その 1 つから作る。書き出しの間に打った字は入らず、原稿も変わらない。同期ブロックの中身と引用を先に解決し、文献の一覧は全体で 1 つにする。コメント（`%%`）は出さない。
- 関連コード：`renderer/export-controller.ts`（`ExportController`）、`renderer/export-document-model.ts`（`createExportDocumentModel`）、`renderer/export-renderer.ts`（`renderResolvedMarkdown`）、`features/special-syntax/shared/special-syntax.ts`（`stripRetreatForExport`）
- テスト：`renderer/export-controller.test.ts`、`renderer/export-document-model.test.ts`、`renderer/synced-block-export.test.ts`

### OUT-02 解決できないものがあるとき
- 受け入れ条件：見つからない引用・同期ブロック・画像があれば、抜けたまま黙って出さず、理由を出して止める。内部の印や ID を出力に残さない。
- 関連コード：`renderer/export-controller.ts`（`ExportController`）、`export-ipc.ts`（`resolutionFailure`）、`export-docx.ts`（`assertTextHasNoUnresolvedResources`）
- テスト：`renderer/export-controller.test.ts`、`renderer/synced-block.test.ts`、`export-pdf.test.ts`

### OUT-03 やめたとき・失敗したとき
- 受け入れ条件：保存先を選ぶ窓でやめると、何も書かない。前からあるファイルは、新しいものができて確かめられてから置き換え、失敗したら前のまま残す。書き出しの間にもう一度押しても、2 つ目は始まらない。書き出しに手を加える MOD が失敗したら、その MOD を飛ばして続け、知らせる。
- 関連コード：`renderer/export-controller.ts`（`ExportController`）、`export-ipc.ts`（`createExportHandlers`）
- テスト：`renderer/export-controller.test.ts`、`export-pdf.test.ts`

### OUT-04 形式ごとの違い
- 受け入れ条件：Markdown では注番号 `[^1]` を記法のまま残し、PDF と Word では注として組む。PDF は Vivliostyle で作り、原稿の文字が HTML として働くことはない。Word は Pandoc で作る。
- 関連コード：`renderer/export-controller.ts`（`exportMarkdown`、`exportPdf`、`exportDocx`）、`export-pdf.ts`（`writePdfWithVivliostyle`）、`export-docx.ts`
- テスト：`renderer/export-controller.test.ts`、`export-pdf.test.ts`、`export-docx.test.ts`。Word では、画像の前後のバッククォートは同じ段落・箇条書きの項目・表の中だけで組にする（表のセルや行をまたぐ組は Pandoc がそう読むので残す。2027-01-01）

## 要確認
- Word の実変換：2027-01-01 に Windows（Pandoc 3.9.0.2）で `export-docx.test.ts` を実行した。当時の 15 件がすべて PASS、`![[…]]` のテストを足した後は 16 件がすべて PASS（Pandoc の実変換を含み、「`<<` の段落の字下げ 0」（EDT-15）と「画像だけの段落の揃え」（EDT-16）も PASS）。できた DOCX を Word で開く確認は NOT VERIFIED。
