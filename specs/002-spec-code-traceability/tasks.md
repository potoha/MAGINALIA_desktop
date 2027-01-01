# Tasks: 仕様書とコードの対応管理

**Input**: `specs/002-spec-code-traceability/` の spec.md, plan.md, research.md, data-model.md, quickstart.md

**Tests**: 検査そのもののテストと、FR-011 の新しいテストを含む。

**仕様書 1 つの作業（以下「対応づけ」）**: ① `data-model.md` の書き方で「関連コード」「テスト」を書く（`data-model.md` の `要件.関連コード` `要件.テスト`）。② 受け入れ条件を実際に確かめるテストにだけ要件 ID を書き足す。無ければ NOT VERIFIED と理由。③ 食い違いは直さず `findings.md` に書く。④ `TRACED_SPECS` に加える。⑤ `npm test --workspace @maginalia/desktop -- spec-command-coverage` と、触ったテストを通す。⑥ 1 仕様書 = 1 コミット。

**テスト追加つき**: 「対応づけ」に加えて、テストが無く自動で確かめられる要件には、テストを新しく書く。今のコードで失敗したら、曲げずに `findings.md` に書いて PO に聞く。

## Phase 1: Setup

- [x] T001 長い TEMP で `npm run typecheck` と `npm test` を実行し、失敗の一覧を specs/002-spec-code-traceability/research.md の R6 に反映する
- [x] T002 `sidecars/reviewer` で `uv run --frozen --extra test python -m pytest -q` を実行し、結果を specs/002-spec-code-traceability/research.md の R6 に追記する
- [x] T003 specs/002-spec-code-traceability/findings.md を作る（列：要件 ID、内容、根拠）。基準で見つけた CRLF の失敗 4 件を最初に記録する

## Phase 2: Foundational（すべてのストーリーの前提）

- [x] T004 `specs/index.local-pre-pull.md` を `docs/handoff/` へ移す（コミットしない）
- [x] T005 `specs/git-sync.md` の索引に無い要件を `specs/index.md` に追加する（状態は `specs/git-sync.md` の記載に合わせ、「検証済み」にはしない）
- [x] T006 行番号の参照を記号名に置き換える: `specs/reviewer.md`（research.md R4 の方法）
- [x] T007 行番号の参照を記号名に置き換える: `specs/git-sync.md`、`specs/settings-panel.md`、ほかに残るもの
- [x] T008 仕様書を読んで要件ごとのコード・記号・テストを返す `apps/desktop/scripts/spec-trace.mjs` と `spec-trace.d.mts` を作る（パスの解決順は data-model.md）

## Phase 3: User Story 2 - ずれたら自動で分かる (P1)

**Goal**: 対応が壊れると要件 ID を挙げて失敗する。**Independent Test**: quickstart.md「検査が効くこと」。

- [x] T009 [US2] 失敗する例を先に書く：記号が無い、ファイルが無い、行番号がある、ワイルドカード、`.py` のテストが ID を名指ししない、を `apps/desktop/src/renderer/spec-command-coverage.test.ts` に追加する
- [x] T010 [US2] `apps/desktop/src/renderer/spec-command-coverage.test.ts` に全仕様書の検査（索引の漏れ、行番号）を入れ、`git-sync.md` の除外を外す
- [x] T011 [US2] `apps/desktop/src/renderer/spec-command-coverage.test.ts` の `TRACED_SPECS` の検査を `spec-trace.mjs` を使う形にし、コードの欄・ファイル・記号・`.py` のテストを確かめる
- [x] T012 [US2] すでに対象の 7 仕様書（`basic-editing` `export-output` `files-and-projects` `links-and-synced-blocks` `saved-versions` `shelf-panel` `workbench`）を、厳しくした検査に通る形に直す
- [x] T013 [US2] quickstart.md の 3 通りの壊し方で失敗することを確かめ、戻してコミットする

## Phase 4: User Story 1 - 要件から、コードとテストが分かる (P1)

**Goal**: 有効な要件すべてに、コードと、テストか NOT VERIFIED がある。**Independent Test**: その仕様書が `TRACED_SPECS` に入って検査が通る。

### 原稿の保存

- [x] T014 [US1] テスト追加つきの確認: `specs/basic-editing.md` の NOT VERIFIED の要件で、自動で確かめられるものにテストを書く
- [x] T015 [US1] テスト追加つきの確認: `specs/files-and-projects.md` の NOT VERIFIED の要件で、自動で確かめられるものにテストを書く
- [x] T016 [US1] テスト追加つきの確認: `specs/saved-versions.md` の NOT VERIFIED の要件で、自動で確かめられるものにテストを書く
- [x] T017 [US1] 対応づけ（テスト追加つき）: `specs/document-history.md`（表型。末尾に `## 対応`）
- [x] T018 [US1] 対応づけ（テスト追加つき）: `specs/cm6-editor.md`

### 引用

- [x] T019 [US1] 対応づけ（テスト追加つき）: `specs/quote-insertion.md`
- [x] T020 [US1] 対応づけ（テスト追加つき）: `specs/citation-notation.md`
- [x] T021 [US1] 対応づけ（テスト追加つき）: `specs/citation-uses.md`（表型）
- [x] T022 [US1] 対応づけ（テスト追加つき）: `specs/bibliography.md`（表型）
- [x] T023 [US1] テスト追加つきの確認: `specs/links-and-synced-blocks.md` の NOT VERIFIED の要件で、自動で確かめられるものにテストを書く
- [x] T024 [US1] 対応づけ（テスト追加つき）: `specs/reviewer.md` の REV-01〜18
- [x] T025 [US1] 対応づけ（テスト追加つき）: `specs/reviewer.md` の REV-19〜39
- [x] T026 [US1] 対応づけ（テスト追加つき）: `specs/reviewer.md` の REV-40 以降。最後の回で `TRACED_SPECS` に加える

### 書架

- [x] T027 [US1] テスト追加つきの確認: `specs/shelf-panel.md` の NOT VERIFIED の要件で、自動で確かめられるものにテストを書く
- [x] T028 [US1] 対応づけ（テスト追加つき）: `specs/selection-capture.md`
- [x] T029 [US1] 対応づけ（テスト追加つき）: `specs/reviewer-supplement.md`
- [x] T030 [US1] 対応づけ（テスト追加つき）: `specs/library-index.md`（表型）

### 同期

- [x] T031 [US1] 対応づけ（テスト追加つき）: `specs/git-sync.md` の SYNC-01〜12
- [x] T032 [US1] 対応づけ（テスト追加つき）: `specs/git-sync.md` の SYNC-13〜23
- [x] T033 [US1] 対応づけ（テスト追加つき）: `specs/git-sync.md` の SYNC-24〜34。最後の回で `TRACED_SPECS` に加える

### 残り

- [x] T034 [US1] 対応づけ: `specs/export-settings.md`
- [x] T035 [US1] 対応づけ: `specs/export-preview.md`
- [x] T036 [US1] 対応づけ: `specs/chapter-outline.md`
- [x] T037 [US1] 対応づけ: `specs/manuscript-count.md`
- [x] T038 [US1] 対応づけ: `specs/page-notes.md`
- [x] T039 [US1] 対応づけ: `specs/special-syntax.md`
- [x] T040 [US1] 対応づけ: `specs/number-notation.md`
- [x] T041 [US1] 対応づけ: `specs/preflight.md`
- [x] T042 [US1] 対応づけ: `specs/insertion-ui.md`
- [x] T043 [US1] 対応づけ: `specs/natural-files.md`
- [x] T044 [US1] 対応づけ: `specs/natural-toolbar.md`
- [x] T045 [US1] 対応づけ: `specs/natural-windows.md`
- [x] T046 [US1] 対応づけ: `specs/settings-panel.md`
- [x] T047 [US1] 対応づけ: `specs/theme.md`
- [x] T048 [US1] 対応づけ: `specs/mod-manager.md`
- [x] T049 [US1] 対応づけ: `specs/installer.md`
- [x] T050 [US1] 対応づけ: `specs/collector.md`
- [x] T051 [US1] 対応づけ: `specs/wizard.md`
- [x] T052 [US1] 対応づけ: `specs/license.md`
- [x] T053 [US1] 対応づけ: `specs/layout-probe.md`
- [x] T054 [US1] 対応づけ: `specs/ocr-reading-quality.md`
- [x] T055 [US1] 対応づけ: `specs/tutorial.md`
- [x] T056 [US1] 対応づけ: `specs/knowledge-importer.md`（表型）
- [x] T057 [US1] 対応づけ: `specs/writing-stats.md`（表型）
- [x] T058 [US1] 対応づけ: `specs/multi-project.md`（MPV だけ。MPJ は対象外）
- [x] T059 [US1] 対応づけ: `specs/export-output.md`（Phase 3 で残った NOT VERIFIED の確認）
- [x] T060 [US1] 対応づけ: `specs/workbench.md`（Phase 3 で残った NOT VERIFIED の確認）

## Phase 5: User Story 3 - コードから要件が分かる (P2)

**Goal**: ファイルかコマンド ID から要件が引ける。**Independent Test**: quickstart.md「逆引き」。

- [x] T061 [US3] 逆引きのテストを `apps/desktop/src/renderer/spec-command-coverage.test.ts` に追加する（ファイル指定、コマンド ID 指定、該当なし）
- [x] T062 [US3] `apps/desktop/scripts/spec-trace.mjs` に、引数がファイルかコマンド ID なら要件 ID を出す入口を足す（コマンドは `specs/commands.md`）
- [x] T063 [US3] `AGENTS.md` の Spec Kit の節に、直す前に逆引きする手順を 1 行足す

## Phase 6: User Story 4 - 使い勝手は変わらない (P1)

**Goal**: 画面とコマンドに差が無い。**Independent Test**: quickstart.md「使い勝手が変わらないこと」。各段階の終わりにも同じ確認をする。

- [x] T064 [US4] `git diff --stat main` で、変更が仕様書、テスト、`apps/desktop/scripts/spec-trace.*`、`AGENTS.md` だけであることを確かめる（2027-01-01：基準は `0de750b`。この 4 種類のほかは、テストだけが使う補助の `apps/desktop/src/renderer/fake-dialog-dom.ts` の 1 件）
- [ ] T065 [US4] 長い TEMP で全テストと pytest を実行し、specs/002-spec-code-traceability/research.md の R6 より失敗が増えていないことを確かめる（未達。2027-01-01：型検査は成功。Desktop は 17 件失敗、pytest は 2 件失敗。この作業で足した失敗するテストが、直るまで残るため。内訳は handoff.md）

## Phase 7: Polish

- [x] T066 `spec-trace.mjs` の件数（コードあり、テストあり、NOT VERIFIED）を出し、SC-001〜SC-004 を PASS / FAIL で specs/002-spec-code-traceability/quickstart.md に追記する
- [x] T067 `specs/index.md` の冒頭の説明（版・基準・要確認）を今の状態に直す
- [x] T068 `/speckit-converge` で仕様とのずれを確認する

## Dependencies

- Phase 1 → 2 → 3 → 4。Phase 5 は Phase 3 の後ならいつでもよい。Phase 6、7 は最後。
- Phase 4 の順番は、原稿の保存 → 引用 → 書架 → 同期 → 残り（clarify の回答）。
- 並行できる作業はほぼ無い。どの対応づけも同じ検査ファイルの `TRACED_SPECS` を変えるので、順に進める。テスト候補の洗い出し（読むだけ）は先読みしてよい。

## Implementation Strategy

- 最小の成果（MVP）: Phase 1〜3 と「原稿の保存」。以後のずれが自動で分かり、いちばん大事な部分が管理できる。
- 段階ごとに区切り、PR にする。マージは PO の承認後。
- 担当: 洗い出しは scout、記入とテスト追加は implementer、実行は runner、段階ごとに reviewer が抜き取りで確認する。

## Phase 8: Convergence

- [ ] T069 ブランチ `fix/traceability-findings` → `refactor/spec-kit-baseline` → `refactor/spec-trace-shelf` の順に取り込み、残る不具合（SLF-03、LIX-01、LIX-08）を直したうえで全テストと pytest を実行し、research.md の R6 より失敗が増えていないことを確かめる per plan: 順番 0（基準） / US4 / T065 (partial)
