# 引き継ぎ（2027-01-01、同期のまとまりの後）

## 現在地
- ブランチ `refactor/spec-trace-shelf`、作業ツリー `.claude/worktrees/spec-trace-shelf`。起点は `refactor/spec-kit-baseline` の 0de750b。未 push。
- T001〜T033 が完了。次は T034（残りのまとまり）。
- 元のチェックアウトでは、別のセッションが `fix/traceability-findings` で不具合を修正中。そちらと合わせるときに、`findings.md`・`tasks.md`・テストで競合しうる。

## 再開の手順
1. `tasks.md` の冒頭の「対応づけ」の手順と `data-model.md` を読む。
2. 次の一文で再開する：「`specs/002-spec-code-traceability/tasks.md` の T034 から実装して」

## 知っておくこと
- テストの前に TEMP と TMP を長いパスにする（`%USERPROFILE%\AppData\Local\Temp`。短縮名だと 6 件失敗する）。
- 検査は `npm test --workspace @maginalia/desktop -- spec-command-coverage`。仕様書を対応づけたら `spec-command-coverage.test.ts` の `TRACED_SPECS` に加える。
- `playwright-core` が無いので、画面を通す検査（`smoke`）は未実行。
- `sync/sync-review-fixes.test.ts` の「preserves intermediate local History when offline…」は、2027-01-01 に 1 回だけ 15 秒の時間切れになった。同じコマンドの再実行では通った。
- 既知の失敗は、`research.md` R6 の基準の分に加えて次のとおり（詳しくは `findings.md`）。
  - EDT-15、EDT-16（`export-docx.test.ts`。Pandoc が要る）
  - CIT-02 の 2 件（`features/citation-uses/register.test.ts`）
  - FIX-02（`export-error-message.test.ts`）
  - REV-04、REV-24（`sidecars/reviewer/tests/test_reviewer_requirements.py`）
  - `deep_json`（`test_magicap_bundle_contract.py`。基準の 1 件と同じ）
  - SLF-02（`shelf-controller.test.ts`。要件の解釈が未確定）
  - SLF-03（`shelf-refresh-feedback.test.ts`）
  - LIX-01 の 2 件、LIX-08 の 1 件（`features/library-index/library-index.test.ts`）
- `deep_json` 以外は、この作業で足した失敗するテスト。扱いを決めるまで、T065 の「基準より失敗が増えていない」は満たせない。
- 追跡していない `docs/handoff` のファイルはコミットしない。
- 以前の作業の未コミット分は `git stash list` の「before switching to main 2026-12-31」。

## PO にまとめて聞くこと（急がない）

### 前からの分
(a)〜(d) は、別のセッションにすでに指示が出ている可能性がある。聞く前に `fix/traceability-findings` の状況を確かめる。
回答欄は、元のチェックアウトの `docs/handoff/002-traceability-human-notes.ipynb`（追跡していない）。

- (a) データ消失などの不具合 REV-04、REV-24、CIT-02、FIX-02、EDT-15、EDT-16：`/speckit-bug-*` で 1 件 1 slug ずつ直すか、置いておくか。推奨は直す（REV-04 から）。直るまで、失敗するテストは失敗のまま残す（推奨）。
- (b) 書き出しプリセットが注の書式の 6 項目を落とす疑い（未再現）を調べるか。推奨は調べる。
- (c) SYNC-03 の状態：解決済み（PO の指示で索引を「実装済み」に合わせた。`findings.md` の SYNC-03）。
- (d) いつ push して下書き PR potoha/MAGINALIA_desktop#237（`refactor/spec-kit-baseline`）を更新するか。推奨は今。

### 今回の分
回答欄は `docs/handoff/002-trace-shelf-human-notes.ipynb`（この作業ツリー。追跡していない）。

- (e) SLF-02・SLF-03・SLF-05 で、要件の文と実装のどちらを正にするか。
  - SLF-02（選んだあとに原稿を直しても入る）：要件の文を「挿入を押したあと」の意味に直す／実装を直す。推奨は要件の文を直す（`findings.md` の解釈が正しければ）。
  - SLF-03（検索の語があっても増減を言う）：実装を直す／要件の文を直す。推奨は実装を直す。
  - SLF-05（参考文献の一覧は書き換わる）：要件の「原稿は変えない」に「一覧を除く」を足す／そのまま。推奨は足す。
- (f) LIX-01（読めない控えの上書き、最初の作り直しで新しい版を上書き）と LIX-08（ISBN の変更に気づかない）を直すか。推奨は直す。
- (g) SYNC-30 の、秘密情報のファイル名が画面に出ない件と、16 MiB を超えるファイルでバックアップが進まない件を調べるか（どちらも未再現）。推奨は調べる。
- (h) このブランチを `refactor/spec-kit-baseline` に取り込むか。取り込む／今は置く。推奨は、不具合修正のブランチが終わってから取り込む。
