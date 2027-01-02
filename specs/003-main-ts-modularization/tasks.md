# Tasks: main.ts を役割ごとに分け、組み立てだけを残す

**Input**: `specs/003-main-ts-modularization/` の spec.md、plan.md、research.md、data-model.md、quickstart.md

**Tests**: 動作を変えないことの確認が目的なので、今あるテストを使う。新しいテストは、M1 の読み取りと行数の上限だけ。

**進め方**: Phase 2 の M1 から順に、1 段 = 1 PR。移すときは、まず文字を変えずに移し、型検査を通してから、引数の受け渡しだけを直す。

## Phase 1: Setup（最初の段の前に 1 回）

- [ ] T001 変更前の基準を取る：型検査、全テスト、quickstart.md の M1 の smoke の結果を `specs/003-main-ts-modularization/baseline.md` に書く
- [ ] T002 `MAGINALIA_IDE/plan` に、分け方と矛盾する記述が無いかを確かめ、見たファイル名を `specs/003-main-ts-modularization/baseline.md` に書く。矛盾があれば止めて PO に聞く

## Phase 2: Foundational（M1。ほかの段はこの後）

- [ ] T003 `main-ts-m1.patch` を当て、読んで確かめる：`apps/desktop/src/smoke/smoke-modes.ts`、`smoke-runner.ts`、`smoke-modes.test.ts`、`apps/desktop/src/main.ts`（research.md R2）
- [ ] T004 `apps/desktop/src/main-size.test.ts` を作る：2 つの `main.ts` の行数が上限以下であることを確かめ、超えたら「`features/` か `app-shell/`、`renderer/shell/` に書く」と出す。上限は今の行数（FR-009）
- [ ] T005 T004 の確認：`apps/desktop/src/main.ts` に仮に 1 行足すと失敗することを見て、戻す
- [ ] T006 quickstart.md の M1 を走らせ、`baseline.md` と比べて PR を出す

**Checkpoint**: 本体側 2,400 行以下。smoke の結果が前と同じ。

## Phase 3: User Story 1 - 本体側（P1、M2 と M3）🎯 MVP

**Goal**: 本体側の直す場所が、data-model.md の表から 1 つに決まる。

**Independent Test**: quickstart.md の M2・M3 と、実機の 4 点。

### M2（1 つの PR）

- [ ] T007 [US1] `apps/desktop/src/app-shell/main-window-ipc.ts` を作る：送り主の検査と `handle` を移し、登録したチャンネルを覚えて `dispose()` で解除する。`ipcMain` に直接登録するものは混ぜない（research.md R3）
- [ ] T008 [US1] T007 のテストを `apps/desktop/src/app-shell/main-window-ipc.test.ts` に書く：別の送り主、子のフレーム、別のページを断る。`dispose()` で全部解除する
- [ ] T009 [P] [US1] 起動画面を `apps/desktop/src/app-shell/startup-window.ts` に移す
- [ ] T010 [P] [US1] 終了時の保存のやり取りを `apps/desktop/src/app-shell/autosave-quit.ts` に移す
- [ ] T011 [US1] `apps/desktop/src/main-size.test.ts` の上限を下げ、quickstart.md の M2 を走らせて PR を出す

### M3（1 つの PR）

- [ ] T012 [P] [US1] 書き出しを `apps/desktop/src/app-shell/export-main.ts` に移し、`apps/desktop/src/lazy-modules.test.ts` の見る場所を直す
- [ ] T013 [P] [US1] 履歴を `apps/desktop/src/app-shell/repository-main.ts` に移す
- [ ] T014 [P] [US1] MOD を `apps/desktop/src/app-shell/mods-main.ts` に移す
- [ ] T015 [P] [US1] Collector を `apps/desktop/src/app-shell/collector-main.ts` に移す
- [ ] T016 [P] [US1] 初回設定を `apps/desktop/src/app-shell/first-run-main.ts` に移す
- [ ] T017 [US1] ファイルとエクスプローラーを `apps/desktop/src/app-shell/explorer-main.ts` に移す
- [ ] T018 [US1] Project と Research Table を `apps/desktop/src/app-shell/workdesk-main.ts` に移す
- [ ] T019 [US1] 動いた記号を指す「関連コード」を `specs/*.md` で直す（`collector.md`、`export-settings.md` など。`node apps/desktop/scripts/spec-trace.mjs apps/desktop/src/main.ts` で探す）
- [ ] T020 [US1] 上限を下げ、quickstart.md の M3 と起動時間・メモリの比較を行って PR を出す

**Checkpoint**: 本体側 1,300 行以下。

## Phase 4: User Story 2 - 画面側（P2、R1 から R4）

**Goal**: 画面側の直す場所が、data-model.md の表から 1 つに決まる。

**Independent Test**: quickstart.md の R1〜R4 と、到達表の差が空であること。

### R1（1 つの PR）

- [ ] T021 [P] [US2] 画面の HTML を `apps/desktop/src/renderer/shell/workbench-html.ts` に移す。中の文字は変えない
- [ ] T022 [P] [US2] 初回設定の画面を `apps/desktop/src/renderer/shell/first-run-screen.ts` に移す
- [ ] T023 [P] [US2] 本体を呼ぶ口を `apps/desktop/src/renderer/shell/desktop-api.ts` に移す。執筆の記録への知らせなどは引数で渡す。本棚と検索の 3 つは残す
- [ ] T024 [US2] HTML を見るテスト（research.md R4）を直し、上限を下げ、quickstart.md の R1 を走らせて PR を出す

### R2（1 つの PR）

- [ ] T025 [P] [US2] プロパティを `apps/desktop/src/renderer/shell/properties-panel.ts` に移す
- [ ] T026 [P] [US2] 履歴の表示を `apps/desktop/src/renderer/shell/repository-view.ts` に移す
- [ ] T027 [P] [US2] タブを `apps/desktop/src/renderer/shell/document-tabs.ts` に移す
- [ ] T028 [US2] 関係するテストと `specs/*.md` を直し、上限を下げ、quickstart.md の R2 を走らせて PR を出す

### R3（1 つの PR。大きければ 3 つに分ける）

- [ ] T029 [US2] Research Table の状態を `apps/desktop/src/renderer/shell/workdesk-session.ts` にまとめ、ほかからは関数で読む
- [ ] T030 [US2] エクスプローラーの状態、表示、操作の順に `apps/desktop/src/renderer/shell/explorer-view.ts` へ移す
- [ ] T031 [US2] Project の作成を `apps/desktop/src/renderer/shell/project-creation.ts` に移す
- [ ] T032 [US2] 関係するテストと `specs/*.md` を直し、上限を下げ、quickstart.md の R3 を走らせて PR を出す

### R4（1 つの PR）

- [ ] T033 [US2] コマンドの登録を `apps/desktop/src/renderer/shell/commands/` の 5 ファイルに移す。登録の順番と、全体のキー操作より前に登録することを保つ（research.md R5）
- [ ] T034 [US2] 到達表を作り直して差が空であることを確かめ、関係するテストと `specs/*.md` を直す
- [ ] T035 [US2] 上限を下げ、quickstart.md の R4 と起動時間・メモリの比較を行って PR を出す

**Checkpoint**: 画面側 3,800 行以下。

## Phase 5: 待っていた部分（M4 と R5。004 と 005 が main に入った後）

- [ ] T036 [US1] 004 と 005 の後の main を読み、data-model.md の M4 と R5 の行を今のコードに合わせて直す
- [ ] T037 [US1] 本棚とレビュワーを `apps/desktop/src/app-shell/shelf-main.ts` と `reviewer-main.ts` に移す
- [ ] T038 [US2] 検索とレビュワーの画面を `apps/desktop/src/renderer/shell/shelf-search.ts` と `reviewer-service.ts` に移す
- [ ] T039 [US1] 関係するテストと `specs/*.md` を直し、上限を下げ、quickstart.md の M4・R5 を走らせて PR を出す

## Phase 6: User Story 3 - 元の大きさに戻らない（P3）

上限のテストは T004 で作り、各段で下げる。ここでは書く場所の決まりを残す。

- [ ] T040 [US3] `AGENTS.md` に、新しい機能は `features/`、骨組みは `app-shell/` と `renderer/shell/`、`main.ts` は組み立てだけ、と書く。R4 の PR に含めてよい

## Dependencies

- T001・T002 → M1（T003〜T006）→ M2 → M3
- M1 → R1 → R2 → R3 → R4。R1 は M2・M3 と並行できる（触るファイルは `main-size.test.ts` だけが重なる）
- M4・R5 は、M3、R4、004、005 のすべての後
- [P] は同じ PR の中で順不同。どれも `main.ts` から切り取るので、同時に書き込まず 1 つずつコミットする

## Implementation Strategy

M1 だけでも効果がある。1 段ごとに PO が確認し、止めても途中の状態でリリースできる。
