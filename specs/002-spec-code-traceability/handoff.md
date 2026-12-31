# 引き継ぎ（2026-12-31、引用のまとまりの後）

## 現在地
- ブランチ `refactor/spec-kit-baseline`。下書き PR は potoha/MAGINALIA_desktop#237（2026-12-31 の時点で、手元が push 済みより先にある）。
- T001〜T026 が完了。次は T027（「書架」のまとまり）。

## 再開の手順
1. `tasks.md` の冒頭の「対応づけ」の手順と `data-model.md` を読む。
2. 次の一文で再開する：「`specs/002-spec-code-traceability/tasks.md` の T027 から実装して」

## 知っておくこと
- テストの前に TEMP と TMP を長いパスにする（`%USERPROFILE%\AppData\Local\Temp`。短縮名だと 6 件失敗する）。
- 検査は `npm test --workspace @maginalia/desktop -- spec-command-coverage`。仕様書を対応づけたら `spec-command-coverage.test.ts` の `TRACED_SPECS` に加える。
- `playwright-core` が無いので、画面を通す検査（`smoke`）は未実行。
- 既知の失敗は、`research.md` R6 の基準の分に加えて次のとおり（詳しくは `findings.md`）。
  - EDT-15、EDT-16（`export-docx.test.ts`。Pandoc が要る）
  - CIT-02 の 2 件（`features/citation-uses/register.test.ts`）
  - FIX-02（`export-error-message.test.ts`）
  - REV-04、REV-24（`sidecars/reviewer/tests/test_reviewer_requirements.py`）
  - `deep_json`（`test_magicap_bundle_contract.py`。基準の 1 件と同じ）
- `deep_json` 以外は、この作業で足した失敗するテスト。扱いを決めるまで、T065 の「基準より失敗が増えていない」は満たせない。
- 追跡していない `docs/handoff` のファイルはコミットしない。
- 以前の作業の未コミット分は `git stash list` の「before switching to main 2026-12-31」。

## PO にまとめて聞くこと（急がない）
回答欄は `docs/handoff/002-traceability-human-notes.ipynb`（追跡していない）。

- (a) データ消失などの不具合 REV-04、REV-24、CIT-02、FIX-02、EDT-15、EDT-16：`/speckit-bug-*` で 1 件 1 slug ずつ直すか、置いておくか。推奨は直す（REV-04 から）。直るまで、失敗するテストは失敗のまま残す（推奨）。
- (b) 書き出しプリセットが注の書式の 6 項目を落とす疑い（未再現）を調べるか。推奨は調べる。
- (c) SYNC-03 の状態：索引は「未着手」、仕様書は「実装済み」。推奨は仕様書に合わせる。
- (d) いつ push して下書き PR #237 を更新するか。推奨は今。
