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
| SLF-02 | 引用を選んだあとで原稿を直しても、そのまま入る（解釈が未確定（要確認）。食い違いの可能性があり、PO に確認する）。挿入先は「挿入」を押した時に取るので、「選んだあと」の変更は調べない。要件が「挿入を押したあと」の意味なら、要件の文のほうを直す。`shelf-controller.test.ts` の「does not insert when the manuscript changed after the quotation was selected」が失敗 | `renderer/shelf-controller.ts` の `insertResult` |
| SLF-03 | 要件は「検索の語があるとき」は増減を言わないとするが、実装は語があっても前の件数が分かれば「前回から N 件追加」などを出す（食い違い。PO に確認する）。同じファイルの既存のテストは今の実装の文言を確かめている。`shelf-refresh-feedback.test.ts` の「gives only the count, with no change in number, while a query is active」が失敗 | `renderer/shelf-refresh-feedback.ts` の `runShelfRefresh` |
| SLF-05 | 文言の確認（PO）。要件の「原稿は変えない」は、生成する参考文献の一覧（目印の間、目印が無ければ末尾に足す）の外、つまり本文と引用の印を変えない意味と読んだ（同じ要件が一覧を今の内容にすることを求め、`specs/bibliography.md` も一覧の更新を求める）。不具合とはしない。文言に「一覧を除く」を足すかは PO が決める | `renderer/references-controller.ts` の `refresh`、`renderer/reference-list.ts` の `refreshReferenceList` |
| SHC-01, SHC-02, SHC-04, SHC-07, PEX-01〜PEX-03 | `shelf-capture-smoke.mjs`、`quote-correction-smoke.mjs`、`project-excerpt-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
| REV-49 | 要件は、条件を満たさないとき（ネイティブ調整の下でジャーナルが committed でない場合を含む）も、種類が同じなら注釈だけ更新するとするが、ジャーナルが無い・committed の v2 でないときは注釈も書かず `conflict` にする。同じ仕様書の REV-48 の追記は、こちら（何も書かない）の扱いを述べていて食い違う。要件の文は変えていない。テストでの再現はしていない（コードを読んだ結果） | `reviewer-shelf-materializer.ts` の `applyProvenanceSupplement`（`journalWritable`） |
| REV-59 | `quote-correction-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
| LIX-01 | 読めない控え（権限やロックで読み込みが失敗する）は、退避せずに作り直して上書きする（不具合。PO に確認する）。要件は退避して作り直すとする。`library-index.test.ts` の「sets an unreadable file aside before writing a new one」が失敗 | `features/library-index/main/library-index-main.ts` の `loadCache`（最後の `catch`） |
| LIX-01 | 起動後の最初の操作が「ライブラリ索引を作り直す」のとき、新しい版の控えを上書きする（不具合。PO に確認する）。作り直しは控えを読まないので、版を調べない。「does not overwrite an index from a newer build when the first action is a rebuild」が失敗 | `features/library-index/main/library-index-main.ts` の `obtain`（`force`）と `build`（`keepInMemoryOnly`） |
| LIX-08 | 本棚の本の ISBN だけを変えても、次の検索で作り直さない（不具合。PO に確認する）。本棚の指紋が本の `isbn13` と、注釈の `url`・`isbn13`・`source`・`location.path` を含まない（注釈の分はテストでの再現はしていない）。「notices a book's ISBN changed on the Shelf」が失敗 | `features/library-index/main/builder.ts` の `shelfFingerprint` |
| LIX-05 | 要件は `renderer/main.ts` などへの追加は登録だけとするが、登録の引数に文書を開いて行へ移る処理があり、`openRegisteredProject`、`registeredProjectForIndexKey` も足されている。テストは登録の呼び出しの回数だけを調べる。要件の文は変えていない | `renderer/main.ts` |
| LIX-01〜LIX-04, LIX-06〜LIX-08 | `library-index-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認。仕様の 34/34 は過去の記録 | 2026-12-31 の `require.resolve("playwright-core")` が `MODULE_NOT_FOUND` |
| SYNC-04 | 要確認：作成の応答が非公開でないとき、要件は「push せず NEEDS_REVIEW」とするが、実装は保存先の作成を失敗にする（登録も送信もせず、「バックアップ先が非公開ではありません」と出す）。状態の表示は未設定のまま。NEEDS_REVIEW が push 前の確認だけを指すとも読めるので、失敗テストにはしていない | `sync/sync-setup.ts` の `setupBackupDestination`、`sync/hosting-provider.ts` の `createPrivateRepository` |
| SYNC-12 | 要確認：拒否のときの固定文言「GitHub での承認が取り消されました。」には、取り直しの案内が無い（期限切れの文言にはある）。画面には「GitHub と接続する」が再び出るので、これで「再取得を案内」を満たすとも読める。失敗テストにはしていない | `features/backup-sync/main/backup-sync-main.ts` の `FAILURE_MESSAGES` |
| SYNC-12 | `backup-sync-electron-probe.mjs` は、この PC に `playwright` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `require.resolve("playwright")` が `MODULE_NOT_FOUND` |
| SYNC-15 | 要確認（要件の文）：「状態の列挙値と固定文言だけを返す」とあるが、`window.maginalia.backup` はアカウント名、確認コード、原因のファイルの相対パス、受け取った文書の本文も返す（SYNC-12・13・30、SYNC-28 の受け取り後が求めるもの）。テストは、トークン・URL・repo 名・フォルダの絶対パスが出ないことで確かめている | `features/backup-sync/shared/ipc-contract.ts` の `BackupStatusView` |
| SYNC-23 | `git-transport.test.ts` の排他のテストは、ロックの取得を 20 ms しか待たず、この PC では失敗することがあった（変更前の版でも 2 回中 1 回）。取得を待ってから確かめる形に直した。確かめる内容は同じ | 2026-12-31 の `vitest -t "never run at the same time"` |
| SYNC-30 | 要確認：要件は 100 MiB 超を push 前に止めて NEEDS_REVIEW にするとするが、ローカル History は 1 ファイル 16 MiB までなので、アプリの通常の操作では checkpoint の時点で失敗し、「同期待ち」になる（送られはしない。コードを読んだ結果で、テストでの再現はしていない）。push 前の検査そのものは、外から作った commit で確かめた。「push 前の検査」の話と読めば要件どおりなので、失敗テストにはしていない。16 MiB を超えるファイルが 1 つあるとバックアップは進まず、表示は「同期待ち」で、ファイル名は出ない（詳しい文言は「このフォルダの履歴を確認できませんでした。」）。50 MiB の警告も、通常の操作では出ないと見られる（履歴の上限が先に効く。`scanOutgoing` の `warnings` は画面向けの状態にも渡していない）。いずれもコードを読んだ結果で、未再現 | `repository-local-history.ts` の `DEFAULT_LOCAL_HISTORY_LIMITS`（`maxFileBytes`）、`repository-filesystem.ts` の `reserveSize`、`sync/sync-orchestrator.ts` の `runSync`、`features/backup-sync/main/backup-sync-main.ts` の `statusFor` |
| SYNC-30 | 不具合の疑い（PO に確認）・未再現：要件は「パス名は画面に出す」とするが、アプリの通常の操作では、秘密情報のファイル名は出ないと見られる。作業フォルダに秘密情報があると、送る前の検査より先に checkpoint が `unsafe-secret` で止まり、同期は NEEDS_REVIEW（`secret-detected`）をパス名なしで返す。保存先の作成では「このフォルダの履歴を確認できませんでした。」だけになる。パス名が出るのは、秘密情報がすでに History にある場合（外から作った commit など）。コードを読んだ結果で、テストでの再現はしていない | `sync/sync-orchestrator.ts` の `runSync`（`unsafe-secret` の分岐）、`sync/sync-setup.ts` の `setupBackupDestination`（`createHistorySnapshot` の失敗） |
| SYNC-33, SYNC-34 | `backup-sync-electron-probe.mjs` は、この PC に `playwright` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `require.resolve("playwright")` が `MODULE_NOT_FOUND` |
| EXP-06 | プリセットの保存が注の書式の 6 項目を落とす件（上の CNT-06 の行）は、EXP-06 の「現在の書き出し設定を保存する」にも反する。このブランチには未修正。別ブランチ `fix/traceability-findings` の a3cf2d6 で修正されている（ここでは確認していない） | `features/export-presets/renderer/export-settings-port.ts` の `createRegistryExportSettingsPort` |
| EXP-09 | 要件は `renderer/main.ts` の追加を登録 1 行と `extraCategories` への追加と import だけとするが、今は設定パネルの登録に `exportCategory`（プリセットの区分を別の窓で作る）の行もある。`boundary.test.ts` はこの行を調べない | `renderer/main.ts` の `registerSettingsPanel` の呼び出し |
| EXP-05 | `export-settings.md` の「未決事項」は D-EXP-02・D-EXP-03 を PO の確認待ちとするが、決定事項の表は 2026-12-07 に承認済みとする | `specs/export-settings.md` |
| EXP-04 | `export-smoke.mjs` は今回の作業では実行していない（画面を通す検査は実行しない指示）。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| PRV-01〜PRV-08 | `export-preview-smoke.mjs`、`note-format-smoke.mjs`、`editor-cm6-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| PRV-05 | 要確認（未再現）：プレビューを組み直すきっかけは、開いている文書と設定と引用の変化だけで、同期ブロックの子のファイルがアプリの外で変わった場合のきっかけは見つからなかった | `renderer/main.ts` の `exportPreviewController.invalidate` を呼ぶ箇所 |
| CHO-01, CHO-02 | `chapter-outline-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認。索引の 19/19 は過去の記録 | 2027-01-01 |
| MSC-01, MSC-02, MSC-04 | `manuscript-count-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| NTF-02 | 要件は「書き出しプリセットにも入り」とするが、プリセットの保存は注の書式の 6 項目を読まず、既定値になる（上の CNT-06、EXP-06 の行と同じ原因）。このブランチには未修正 | `features/export-presets/renderer/export-settings-port.ts` の `read` |
| NTF-01〜NTF-03 | `note-format-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。`note-pages-pdf.cjs` も実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| SYN-02 | `build-preview.test.ts` の「uses the composed text and leaves retreated paragraphs out」は、退避を含まない文で確かめていて、名前の「退避を除く」を確かめていない。テストには要件 ID を付けていない。プレビューで退避が出ないことの自動テストは無い | `features/export-preview/shared/build-preview.test.ts` |
| SYN-05〜SYN-12 | `editor-cm6-smoke.mjs`、`notes-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。`special-syntax-pdf.cjs` も実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| NUM-01, NUM-02, NUM-04〜NUM-06 | `number-notation-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| PRE-01, PRE-02, PRE-05〜PRE-07 | `preflight-smoke.mjs`、`quote-length-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| IUI-04 | 要件のテスト欄は「`renderer/command-registry` の単体テスト」を挙げていたが、挿入の検索語や `addKeywords` を確かめる単体テストは無い。対応表から外した | `renderer/command-registry.test.ts` |
| IUI-01, IUI-02, IUI-05 | `insertion-ui.test.ts` の見出しとコメントは、インストーラーの略称 INS（INS-01〜05）を使っていて、IUI のつもりと読める。名前は変えず、IUI の ID のコメントを足した | `features/insertion-ui/insertion-ui.test.ts`、`features/insertion-ui/manifest.ts` |
| IUI-01〜IUI-07 | `insertion-ui-smoke.mjs`、`preflight-smoke.mjs`、`manuscript-count-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| NFL-01〜NFL-06 | `exo-natural-explorer-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| NTB-01〜NTB-06, NTB-08 | `exo-natural-toolbar-smoke.mjs`、`exo-natural-dock-smoke.mjs`、`exo-natural-window-smoke.mjs`、`exo-natural-reach-smoke.mjs`、`editor-table-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| NWN-01〜NWN-13 | `exo-natural-window-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。各要件の「状態：自動テストとスモーク PASS」は過去の記録で、今回は確かめていない | 2027-01-01 |
| NWN-05 | テスト欄は「単体テスト」と書いていたが、専用作業ウィンドウの中の操作を確かめる単体テストは見つからなかった（ファイル名の指定も無かった）。NOT VERIFIED にした | `specs/natural-windows.md` |
| NWN-13 | 要件は増えを「測って記録する」（目安 +30MB）とするが、記録した値は仕様にも索引にも無い。smoke は INFO 行に出すだけで、値では落ちない | `apps/desktop/test/exo-natural-window-smoke.mjs` |
| SET-01, SET-08, SET-09, SET-14 | `settings-smoke`（`test/settings-smoke.mjs` と `settings-smoke.ts`）と `workbench-ui-smoke.mjs` は、今回の作業では実行していない（画面を通す検査は実行しない指示）。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| SET-11 | 状態は「検証済み」だが、コントラスト・実描画・24px 未満のクリック領域を確かめる自動テストは見つからなかった（仕様のテスト欄も「実測は未確認（U10）」）。状態は変えていない | `features/settings-panel/renderer/settings-panel-css.test.ts` |
| MOD-01〜MOD-05, MOD-07, MOD-08 | `mod-manager-smoke.mjs` は、この PC に `playwright-core` が無く実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| INS-08, INS-09 | `web-install-smoke.mjs` は今回実行していない（画面を通す検査は実行しない指示。NDLOCR のパックも要る）。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| COL-13 | `collector-wizard-smoke.mjs` は今回実行していない（画面を通す検査は実行しない指示。`playwright-core` も無い）。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| WIZ-01, WIZ-03, WIZ-04, WIZ-11, WIZ-13 | `collector-wizard-smoke.mjs` は今回実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| ORQ-04 | 要件の「関連コード」は `_crease_valley` を挙げていたが、今のコードに無い。対応表は `detect_neighbor`・`_crease_scores`・`_crease_shading` にした | `sidecars/reviewer/src/marginalia_reviewer/layout_probe.py` |
| TUT-01〜TUT-05, TUT-07, TUT-08 | `tutorial-smoke.mjs` は今回実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| KNW-08 | 要件は IPC を 4 本（import / list / search / get）とするが、0.2.11 で OCR が加わり 5 本。要件の文は変えていない **解決**（2027-01-01、PO の指示） | `features/knowledge/main/knowledge-main.test.ts` の「registers exactly the five channels」 |
| OCR-03, OCR-09 | 偽の NDLOCR-Lite を起動するテストは `describe.skipIf(process.platform === "win32")` で、対象の Windows では走らない **解決**（2027-01-01、PO の指示） | `features/knowledge/main/ocr/ocr.test.ts` |
| OCR-01, OCR-04〜OCR-07 | `knowledge-ocr-smoke.mjs` は今回実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| STA-01〜STA-02, STA-04〜STA-10 | `writing-stats-smoke.mjs` は今回実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| STA-02〜STA-05 | `writing-stats.test.ts` の見出しの ID は今の要件とずれている（保存の describe が「STA-03, STA-05」、まとめの describe が「STA-02, STA-04」）。名前は変えず、コメントで今の ID を足した | `features/writing-stats/writing-stats.test.ts` |
| MPV-01〜MPV-06 | `reference-view-smoke.mjs` は今回実行していない。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2027-01-01 |
| OUT-04 | `export-output.md` の「要確認」は、Word の実変換を NOT VERIFIED とするが、この PC（Pandoc 3.9.0.2）では `export-docx.test.ts` の実変換が走り、10 件が通り 2 件（EDT-15、EDT-16）が失敗する。文は変えていない **解決**（2027-01-01、PO の指示） | 2027-01-01 の `npm test -- export-docx` |
| LIC-01, LIC-03 | `license.md` の備考は、基準ブランチが MIT で `TRADEMARKS.md` が無く、状態を「未着手」にしたと書くが、今のブランチは AGPL で `TRADEMARKS.md` があり、状態の行は「検証済み」。文は変えていない **解決**（2027-01-01、PO の指示） | `specs/license.md` の備考と、直下の LICENSE・TRADEMARKS.md |
