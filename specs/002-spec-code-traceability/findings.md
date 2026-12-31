# Findings

対応づけの途中で見つけた食い違いと不具合。この作業では直さない（FR-009）。

| 要件 ID | 内容 | 根拠 |
| --- | --- | --- |
| — | `installer-shortcut.test.ts` の 3 件は、行末が LF である前提で調べている。`core.autocrlf=true` の Windows では `installer-shortcut.nsh` が CRLF になり失敗する | `git ls-files --eol` が `i/lf w/crlf`。テストは `…RetireOldDesktopShortcut ALPHA1\n` を探す |
| — | `tutorial-sample.test.ts` の 1 件は、`Tutorial_sample_setup/` の作業コピーが CRLF のため失敗する。`.gitattributes` は `-text` で索引は LF なので、この PC の古いチェックアウトが残っていると見られる。取り出し直せば直る見込み（未実施） | `git ls-files --eol` が `i/lf w/crlf attr/-text` |
| — | `test_magicap_bundle_contract.py` の `test_deep_json_string_validation_is_reported_as_bundle_error` は、Python 3.11 では準備の `json.loads(nested)` が `RecursionError` になる。`requires-python` は `>=3.11` | 2026-12-31 の pytest（3.11.15）。新しい版の Python では未確認 |
| SYNC-03 | 索引の状態は「未着手」だが、`git-sync.md` は「実装済み」（第2ブロックで満たした）。2026-12-31、PO の指示で索引を「実装済み」に合わせた（解決） | `specs/index.md` と `specs/git-sync.md` の SYNC-03 |
| SYNC-06, SYNC-17 | `git-sync.md` の状態は「実装済み（一部）」。索引には「一部」の区分が無いので「実装済み」で追加した | `specs/git-sync.md` |
| DHI-07 | 要件は、描画側ができるのを「枝の先端を足すことと、取り消しの手順の置きかえ」だけとするが、実装では履歴ツリーの置きかえ（`writeTree`）と、戻す直前の今の状態を残すこと（`keepCurrent`）もできる。残した状態の書きかえ・削除はできない。要件の文は変えていない | `features/document-history/shared/preload-api.ts`、`shared/ipc-contract.ts` の冒頭の注記 |
| DHI-03, DHI-04, DHI-06, DHI-08〜DHI-12 | `document-history-smoke.mjs` と `history-tree-smoke.mjs` は、この PC に `playwright-core` が無く実行できなかった（`Cannot find module 'playwright-core'`）。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `node test/document-history-smoke.mjs`、`node test/history-tree-smoke.mjs`（終了コード 1） |
| EDT-04 | 要件は同期ブロックの部品を「⧉ 同期ブロック：対象」とするが、行を占めるマーカーは 0.2.16 からカードになり、見出しは「⧉ 対象」。前者の表示は文中のマーカーだけ | `features/cm6-editor/renderer/live-preview.ts` の `SyncedBlockWidget` |
| EDT-08 | 要件は `renderer/main.ts` の追加を登録の呼び出し（とセレクタ 1 つ）だけとするが、今は `createSyncedPreviewMap` の結線、`setSourceView` の呼び出し、表のコマンドなどもある。`boundary.test.ts` は呼び出しの回数だけを調べる | `renderer/main.ts` |
| EDT-18 | `editor-table-smoke.mjs` の「Backspace behind the table selects it」は、Backspace を 2 回押したあと「全選択のまま」か「表が残っている」なら合格なので、1 回目で選び 2 回目で消すことを確かめていない。表の直前の Delete の確認は無い | `test/editor-table-smoke.mjs` |
| EDT-01, EDT-03〜EDT-07, EDT-09〜EDT-19 | CodeMirror のスモーク 5 本は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | `require.resolve("playwright-core")` が失敗（2026-12-31） |
| EDT-15 | DOCX で `<<` の段落が字下げ 0 にならない（不具合。PO に確認する）。「No Indent」の字下げは Pandoc に渡す前の reference.docx を直すが、そこにはこのスタイルが無く何もしない。出力の `NoIndent` は `BodyText` を継ぐだけなので、字下げが残る | `export-docx.ts` の `setParagraphIndent` と `writeDocxWithPandoc`。`export-docx.test.ts` の「writes a `<<` paragraph with the No Indent style」が失敗（Pandoc 3.9.0.2） |
| EDT-16 | DOCX で画像だけの段落が揃わない（不具合。PO に確認する）。Pandoc は画像だけの段落を図にするので、段落のスタイルは `CaptionedFigure` になり「Image Right」が付かない。EDT-15 と同じ理由で、スタイルの `w:jc` と字下げ 0 も入らない | `export-docx.ts` の `imageAlignDocxParagraph`。`export-docx.test.ts` の「aligns an image paragraph with its own style」が失敗（Pandoc 3.9.0.2） |
| QIN-06 | 要件は `renderer/main.ts` の追加を登録の呼び出し 1 つと本棚の行のボタン 2 つだけとするが、今は QIN-08 の本棚の全文を読む `resolveQuote`、書き出し前のチェック（QIN-07）の長さの判定（`INLINE_QUOTE_LIMIT`、`displayedQuoteLength`）もある | `renderer/main.ts` |
| QIN-02〜QIN-05, QIN-07, QIN-08 | `quote-insertion-smoke.mjs`、`quote-length-smoke.mjs`、`quote-excerpt-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認。要件の文にある 6/6、12/12 は過去の記録 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
| CNT-06 | 書き出しプリセットは注の書式（`noteFormat`、`headNoteShare`、`footNoteShare`、`headNoteFontSize`、`footNoteFontSize`、`noteRule`）を保存しないと見られる（CNT ではなく注の書式の不具合の疑い。PO に確認する）。`read()` がこの 6 項目を読まないので、保存すると既定値になる。引用の表記は保存される。テストでの再現はしていない | `features/export-presets/renderer/export-settings-port.ts` の `createRegistryExportSettingsPort`（`apply` の一覧にはあるが `read` に無い） |
| CNT-02 | `notation.ts` の `DEFAULT_CITATION_NOTATION` の注記は「仮置き、要 PO 確認」のままだが、仕様では D-CNT-01 は承認済み | `features/citation-notation/shared/notation.ts`、`specs/citation-notation.md` の決定事項 |
| CNT-01〜CNT-06 | `citation-notation-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。`export-smoke.mjs` も今回は実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 |
| CIT-02 | 読んだ後に文書が変わると、引用でない場所にカーソルを置き、知らせも出ない（不具合。PO に確認する）。`reveal` は、開いた後に同じ読み手で文書を読み直し、古い位置の文字列を「印」として使うので、変わった後の本文の同じ位置と必ず一致する。`register.test.ts` の「finds the same marker again…」「says so when the marker is gone…」が失敗 | `features/citation-uses/renderer/register.ts` の `reveal` |
| FIX-02 | 書き出しの失敗の文言にパスが入ることがある（不具合。PO に確認する）。分岐に無いコード（`EIO` など）のエラーで、パスに日本語があると、人向けの文言とみなして `error.message` をそのまま返す。`export-error-message.test.ts` の「…uncommon error on a Japanese path」が失敗 | `export-error-message.ts` の `isUserFacing` |
| CIT-01〜CIT-04 | `citation-uses-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認。仕様の 15/15 は過去の記録 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
| BIB-03 | 要件は「今の文書の出典と手で追加した項目」のうち欠けたものを一覧にするとするが、実装は「書き出しに入れる」がオフの手入力の項目を不足の一覧に出さない。要件の文は変えていない | `features/bibliography/renderer/register.ts` の `rows` |
| BIB-02〜BIB-04 | `bibliography-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認。仕様の 14/14 は過去の記録 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
| REV-04 | 要件は、元画像が `.rotated/` という名前のフォルダにあっても削除されないとするが、削除される（不具合の疑い。PO に確認する）。`rotate_page` はフォルダ名だけで「自分が作った複製」と判断する。今の `.magicap` の取り込みは画像を `images/` か `pages/` に置くので、起こりうるのは旧形式の取り込みなど限られた場合と見られる（未確認）。`test_rev_04_original_in_a_folder_named_rotated_is_never_deleted` が失敗 | `db.py` の `rotate_page`、`rotate.py` の `is_rotated_copy` |
| REV-12 | 「結合されていない引用の結果には追加項目が付かず `pageLabel` は保存値のまま」は、範囲の表記（`110-112`）については後の REV-41 と食い違う（実装は REV-41 のとおり）。要件の文は変えていない | `db.py` の `_shelf_page_fields` |
| REV-18 | 要件は「OCR が終わっていないページでは 409」とするが、文字認識に失敗した（`FAILED`）ページは 200 になり、状態が `NEEDS_REVIEW` になる（要確認）。テストでの再現はしていない | `db.py` の `update_ocr_orientation_override` |
| REV-24 | ファイルの削除に失敗したとき、ログに絶対パスが出る（不具合。PO に確認する）。`_remove_page_files` は文言にはファイル名だけを使うが、`exc_info=True` で OS の例外を書くため、例外の文言の絶対パスが残る。`test_rev_24_failed_removal_is_logged_without_the_absolute_path` が失敗 | `db.py` の `_remove_page_files` |
| REV-26 | 要件は「移した件数をログに残す」とするが、移したフォルダーごとに 1 行を残すだけで、件数は出さない（`create_app` は戻り値を使わない）。要件の文は変えていない | `db.py` の `sweep_orphan_imports`、`app.py` の `create_app` |
| REV-24 | 回した古い複製の削除に失敗したときも、ログに絶対パス（`old_path`）が出る（REV-24 と同じ種類。テストでの再現はしていない） | `db.py` の `rotate_page`（`could not remove superseded rotated image %s`） |
| SLF-02 | 引用を選んだあとで原稿を直しても、そのまま入る（食い違い。PO に確認する）。挿入先は「挿入」を押した時に取るので、「選んだあと」の変更は調べない。要件が「挿入を押したあと」の意味なら、要件の文のほうを直す。`shelf-controller.test.ts` の「does not insert when the manuscript changed after the quotation was selected」が失敗 | `renderer/shelf-controller.ts` の `insertResult` |
| SLF-03 | 要件は「検索の語があるとき」は増減を言わないとするが、実装は語があっても前の件数が分かれば「前回から N 件追加」などを出す（食い違い。PO に確認する）。同じファイルの既存のテストは今の実装の文言を確かめている。`shelf-refresh-feedback.test.ts` の「gives only the count, with no change in number, while a query is active」が失敗 | `renderer/shelf-refresh-feedback.ts` の `runShelfRefresh` |
| SLF-05 | 要件は「原稿は変えない」とするが、読み直しは原稿の参考文献の一覧（目印の間）を書きかえ、目印が無ければ末尾に足す（食い違い。PO に確認する）。要件が引用の印と本文だけを指すなら、要件の文のほうを直す。`references-controller.test.ts` の「does not change the manuscript when the quotations are read again」が失敗 | `renderer/references-controller.ts` の `refresh`、`renderer/reference-list.ts` の `refreshReferenceList` |
| SHC-01, SHC-02, SHC-04, SHC-07, PEX-01〜PEX-03 | `shelf-capture-smoke.mjs`、`quote-correction-smoke.mjs`、`project-excerpt-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
| REV-49 | 要件は、条件を満たさないとき（ネイティブ調整の下でジャーナルが committed でない場合を含む）も、種類が同じなら注釈だけ更新するとするが、ジャーナルが無い・committed の v2 でないときは注釈も書かず `conflict` にする。同じ仕様書の REV-48 の追記は、こちら（何も書かない）の扱いを述べていて食い違う。要件の文は変えていない。テストでの再現はしていない（コードを読んだ結果） | `reviewer-shelf-materializer.ts` の `applyProvenanceSupplement`（`journalWritable`） |
| REV-59 | `quote-correction-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
