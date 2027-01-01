# 引き継ぎ（2027-01-01、PO 回答分を直した後）

## 現在地
- ブランチ `fix/traceability-round2`（`refactor/spec-kit-baseline` の 2603a4e から）、作業ツリー `.claude/worktrees/merge-baseline`。未 push、未マージ。
- T001〜T064 と T066〜T068 が完了。T065 は未達（下の「テストの状態」）。
- 不具合の修正の下書き PR は potoha/MAGINALIA_desktop#237（このブランチの分は含まない）。

## 次の一手
1. このブランチをレビューして取り込む。
2. SYNC-30 の直し方を PO に確認する（`.specify/bugs/sync-30-*/assessment.md` の Open Questions）。

## PO 回答分（2027-01-01 に実装）
- DOCX のキャプション（案 B）：`![[パス]]` はファイル名を印字しない（bug `docx-embed-file-name-caption`）。
- SLF-03（bug `slf-03-search-refresh-delta`）。
- LIX-01 の 2 件（bug `lix-01-unreadable-index`、`lix-01-rebuild-newer-index`）。退避に失敗した控えは上書きせず、その回はメモリだけに持つ（D-LIX-01 に追記）。
- LIX-08（bug `lix-08-shelf-fingerprint`）。指紋の作り方が変わったので、既存の控えは最初の検索で 1 回作り直す。
- SLF-02、SLF-05：要件の文を直した。

## 未実装
- SYNC-30：2 件とも再現した。直し方は PO が決める（未修正）。
  - 秘密情報のファイル名が画面に出ない（bug `sync-30-secret-path-not-shown`）。
  - 16 MiB を超えるファイルでバックアップが進まず、名前も出ない（bug `sync-30-large-file-stays-pending`）。

## レビュー後の修正（2027-01-01）
- DOCX：同じ段落に対になっていない `` ` `` があると `![[…]]` の画像が落ちる回帰（db29914 で混入）を直した。
- LIX-01：壊れた控えを同時に読むと、再起動まで控えを保存しなくなる点を直した。
- 未修正（db29914 より前から）：DOCX の画像の書き換えは、表のセルや箇条書きの項目をまたいで `` ` `` を対にする。

## 未回答
- EXP-09、EXP-05、PRV-05（内容は `findings.md`）。

## テストの状態（2027-01-01）
- `fix/traceability-round2` で実行した。
- 型検査：成功。
- Desktop（`npm test`）：3,392 件中 3,341 成功、13 失敗、38 スキップ。このあと git-sync の spec-command-coverage の 1 件を直した。
- spec-command-coverage：63 件成功。
- Reviewer の pytest：このブランチでは実行していない（Python の変更は無い）。取り込み直後の値は 584 成功、0 失敗、6 スキップ。
- 残る 12 件の内訳
  - CRLF の既知の 3 件：`installer-shortcut.test.ts`。
  - SYNC-30 の再現 5 件：`features/backup-sync/main/backup-sync-main.test.ts`。
  - 時間切れ 1 件：`project-service.test.ts` の SLF-04。単独の再実行では PASS。
  - 作業ツリーの環境の 3 件：`renderer-notices.test.ts`、`exo/natural` の `icons.test.ts`、`shelf-native-mutex.test.ts`。作業ツリーの `node_modules` に依存が入っておらず、native の addon もビルドしていないため。
- Word で開いた見た目、実アプリの画面は NOT VERIFIED。
- smoke はこのブランチでは実行していない。下の記録は取り込み直後のもの。

## smoke（2027-01-01）
- 仕様書が名前を挙げる smoke のうち 44 本が PASS。`image-drag-align` と `exo-natural-window` は、他の処理と同時の 1 回目は失敗し、単独の再実行で PASS。
- 未実行：`workdesk-navigation-acceptance-smoke.mjs`（引数が必要）、`web-install-smoke.mjs`（配布物の作成が必要）、`backup-sync-electron-probe.mjs`（`playwright` が必要）、PDF を目で見る `*-pdf.cjs`。
- `knowledge-ocr-smoke.mjs` は、Windows で 4 項目を省略する（9/13）。
- `.claude/worktrees/spec-trace-shelf` の `node_modules/playwright-core`（1.66.1、`--save` なし）は残っている。

## 知っておくこと
- テストの前に TEMP と TMP を長いパスにする（`%USERPROFILE%\AppData\Local\Temp`）。
- 検査は `npm test --workspace @maginalia/desktop -- spec-command-coverage`。
- `specs/index.md` の末尾の「合計 414 要件…」は古い（今の行数は 439）。直していない。
- 追跡していない `docs/handoff` のファイルはコミットしない。
- 以前の作業の未コミット分は `git stash list` の「before switching to main 2026-12-31」。
- 残っている既知の失敗（詳しくは `findings.md`）：`installer-shortcut` の 3 件（CRLF）。古いチェックアウトでは `tutorial-sample` の 1 件（CRLF）。pytest の `deep_json`（今回は失敗せず）、git-transport の SYNC-23（負荷がかかると不安定）。
- EXP-06 の修正前に保存した書き出しプリセットは、保存し直しが要る。
