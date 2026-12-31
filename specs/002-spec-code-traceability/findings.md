# Findings

対応づけの途中で見つけた食い違いと不具合。この作業では直さない（FR-009）。

| 要件 ID | 内容 | 根拠 |
| --- | --- | --- |
| — | `installer-shortcut.test.ts` の 3 件は、行末が LF である前提で調べている。`core.autocrlf=true` の Windows では `installer-shortcut.nsh` が CRLF になり失敗する | `git ls-files --eol` が `i/lf w/crlf`。テストは `…RetireOldDesktopShortcut ALPHA1\n` を探す |
| — | `tutorial-sample.test.ts` の 1 件は、`Tutorial_sample_setup/` の作業コピーが CRLF のため失敗する。`.gitattributes` は `-text` で索引は LF なので、この PC の古いチェックアウトが残っていると見られる。取り出し直せば直る見込み（未実施） | `git ls-files --eol` が `i/lf w/crlf attr/-text` |
| — | `test_magicap_bundle_contract.py` の `test_deep_json_string_validation_is_reported_as_bundle_error` は、Python 3.11 では準備の `json.loads(nested)` が `RecursionError` になる。`requires-python` は `>=3.11` | 2026-12-31 の pytest（3.11.15）。新しい版の Python では未確認 |
| SYNC-03 | 索引の状態は「未着手」だが、`git-sync.md` は「実装済み」（第2ブロックで満たした）。索引は変えていない | `specs/index.md` と `specs/git-sync.md` の SYNC-03 |
| SYNC-06, SYNC-17 | `git-sync.md` の状態は「実装済み（一部）」。索引には「一部」の区分が無いので「実装済み」で追加した | `specs/git-sync.md` |
| DHI-07 | 要件は、描画側ができるのを「枝の先端を足すことと、取り消しの手順の置きかえ」だけとするが、実装では履歴ツリーの置きかえ（`writeTree`）と、戻す直前の今の状態を残すこと（`keepCurrent`）もできる。残した状態の書きかえ・削除はできない。要件の文は変えていない | `features/document-history/shared/preload-api.ts`、`shared/ipc-contract.ts` の冒頭の注記 |
| DHI-03, DHI-04, DHI-06, DHI-08〜DHI-12 | `document-history-smoke.mjs` と `history-tree-smoke.mjs` は、この PC に `playwright-core` が無く実行できなかった（`Cannot find module 'playwright-core'`）。対応表に名前を挙げたのは中身を読んだ結果で、合否は未確認 | 2026-12-31 の `node test/document-history-smoke.mjs`、`node test/history-tree-smoke.mjs`（終了コード 1） |
