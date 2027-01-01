# 引き継ぎ（2027-01-01、ブランチを取り込んだ後）

## 現在地
- ブランチ `refactor/spec-kit-baseline`、作業ツリー `.claude/worktrees/merge-baseline`。`fix/traceability-findings`、`refactor/spec-trace-shelf` の順に手元で取り込んだ。未 push。
- T001〜T064 と T066〜T068 が完了。T065 は未達（下の「テストの状態」）。残りは T069（取り込みは済んだ。不具合の修正が残る）。
- 不具合の修正の下書き PR は potoha/MAGINALIA_desktop#237。

## 次の一手
1. 下の「回答済みで未実装」を直す。
2. 直した後に T069 の全テストと pytest を実行する。

## 回答済みで未実装（PO 回答）
- DOCX のキャプションは案 B で直す。
- SLF-02：要件の文を直す（「挿入を押したあと」の意味）。
- SLF-05：要件の文を直す（「原稿は変えない」から参考文献の一覧を除く）。
- SLF-03：実装を直す。
- LIX-01、LIX-08：直す。
- SYNC-30：調べる（秘密情報のファイル名が画面に出ない件、16 MiB を超えるファイルでバックアップが進まない件。どちらも未再現）。

## 未回答
- EXP-09、EXP-05、PRV-05（内容は `findings.md`）。

## テストの状態（2027-01-01）
- 取り込み後に `.claude/worktrees/merge-baseline` で実行した。
- 型検査：成功。
- Desktop（`npm test`）：3,383 件中 3,333 成功、12 失敗、38 スキップ。
- Reviewer の pytest：584 成功、0 失敗、6 スキップ。
- Desktop の 12 件の内訳
  - 未修正の不具合の失敗するテスト 5 件：SLF-02、SLF-03、LIX-01 の 2 件、LIX-08。
  - CRLF の既知の 3 件：`installer-shortcut.test.ts`。
  - 時間切れ 1 件：`project-service.test.ts` の SLF-04。単独の再実行では通った。
  - 作業ツリーの環境の 3 件：`renderer-notices.test.ts`、`exo/natural` の `icons.test.ts`、`shelf-native-mutex.test.ts`。作業ツリーの `node_modules` に依存が入っておらず、native の addon もビルドしていないため。
- REV-04、REV-24、REV-26、CIT-02、FIX-02、EDT-15、EDT-16、EXP-06 のテストは、取り込み後にすべて PASS。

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
