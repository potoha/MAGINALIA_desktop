# 引き継ぎ（2027-01-01、不具合の修正の後）

## 現在地
- ブランチ `fix/traceability-findings`（`refactor/spec-kit-baseline` の上に積んでいる）。下書き PR は potoha/MAGINALIA_desktop#237。
- T001〜T026 が完了。次は T027（「書架」のまとまり）。
- T027 以降は、`fix/traceability-findings` から、または両方のブランチがマージされた後に始める。

## 再開の手順
1. `tasks.md` の冒頭の「対応づけ」の手順と `data-model.md` を読む。
2. 次の一文で再開する：「`specs/002-spec-code-traceability/tasks.md` の T027 から実装して」

## PO の回答（2026-12-31、すべて推奨どおり）
- 不具合 REV-04、REV-24、CIT-02、FIX-02、EDT-15、EDT-16、EXP-06 は `fix/traceability-findings` で修正した。
- SYNC-03 は索引を仕様書の「実装済み」に合わせた。

## 知っておくこと
- テストの前に TEMP と TMP を長いパスにする（`%USERPROFILE%\AppData\Local\Temp`）。
- 検査は `npm test --workspace @maginalia/desktop -- spec-command-coverage`。仕様書を対応づけたら `spec-command-coverage.test.ts` の `TRACED_SPECS` に加える。
- `playwright-core` が無いので、画面を通す検査（`smoke`）は未実行。
- 残っている既知の失敗（詳しくは `findings.md`）。
  - `installer-shortcut` の 3 件、`tutorial-sample` の 1 件（CRLF）
  - pytest の `deep_json`（`test_magicap_bundle_contract.py`）
  - git-transport の SYNC-23（負荷がかかると不安定）
- EXP-06 の修正前に保存した書き出しプリセットは、保存し直しが要る。
- 追跡していない `docs/handoff` のファイルはコミットしない。
- 以前の作業の未コミット分は `git stash list` の「before switching to main 2026-12-31」。

## PO に聞くこと（未回答）
- DOCX は画像のキャプション（`![[...]]` の画像ではファイル名）を印字し続けるか。PDF とプレビューは印字しない。推奨は、印字をやめてそろえる。
