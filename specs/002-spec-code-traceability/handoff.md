# 引き継ぎ（2026-12-31）

## 現在地
- ブランチ `refactor/spec-kit-baseline`（main `cfe4ef4` から）。push も PR もまだ。
- Phase 1〜3（T001〜T013）が完了。次は Phase 4 の T014（原稿の保存）。
- 「原稿の保存」の 3 仕様書（T014〜T016）は対応づけ済みで、残るのは NOT VERIFIED の見直しだけ。T017 `document-history`、T018 `cm6-editor` から本格的な作業になる。

## 再開の手順
1. `tasks.md` の冒頭の「対応づけ」の手順と `data-model.md` を読む。
2. 次の一文で再開する：「`specs/002-spec-code-traceability/tasks.md` の T014 から実装して」

## 知っておくこと
- テストの前に TEMP と TMP を長いパスにする（短縮名だと 6 件失敗する）。
- 既知の失敗は `research.md` R6 と `findings.md`。
- 検査は `npm test --workspace @maginalia/desktop -- spec-command-coverage`。仕様書を対応づけたら `spec-command-coverage.test.ts` の `TRACED_SPECS` に加える。
- 行番号から置き換えた記号名（T006・T007）は機械的な割り出し。各仕様書の対応づけで要件に合うか見直す。
- 追跡していない `docs/handoff/index.local-pre-pull.md` と `docs/handoff/local-before-main-2026-12-31/` はコミットしない。
- 元の作業の未コミット分は `git stash list` の「before switching to main 2026-12-31」。

## PO にまとめて聞くこと（急がない）
- SYNC-03 の状態：索引は「未着手」、仕様書は「実装済み」。どちらに合わせるか（推奨：仕様書）。
- push して下書き PR を作る時期（推奨：「原稿の保存」が終わったら）。
