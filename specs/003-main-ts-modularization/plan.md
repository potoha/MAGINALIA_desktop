# Implementation Plan: main.ts を役割ごとに分け、組み立てだけを残す

**Branch**: 段ごとに `refactor/main-ts-<段>`（例：`refactor/main-ts-m1`） | **Date**: 2027-01-02 | **Spec**: [spec.md](./spec.md)

## Summary

本体側と画面側の `main.ts` から、役割ごとの部品を 1 段ずつ切り出す。1 段 = 1 PR とし、動作は変えない。本体側から始め、画面側に進む。レビュワー、本棚、検索の部分は、004 と 005 が main に入ってから動かす。

## Technical Context

**Language/Version**: TypeScript、Electron（本体・橋渡し・画面の 3 つ）
**Primary Dependencies**: 追加しない
**Storage**: 変えない
**Testing**: Vitest、型検査、`apps/desktop/test/*-smoke.mjs`（実際の Electron）
**Target Platform**: Windows。Linux の確認は参考とする
**Project Type**: desktop app
**Performance Goals**: 起動時間とメモリを悪くしない（SC-005）
**Constraints**: 動作、コマンド ID、通信のチャンネル名、文言を変えない
**Scale/Scope**: 3,244 行と 6,725 行の 2 ファイル

## Constitution Check

| 原則 | 結果 |
|---|---|
| I. ローカル優先 | PASS。保存の形と場所を変えない |
| II. 原稿を壊さない | PASS。保存の部品は動かすだけで、書き直さない。編集と保存の smoke で確かめる |
| III. 開発知識なしで使える | PASS。利用者向けの変更なし。コマンドは全部残る |
| IV. 仕様とコードを一緒に変える | 動いた記号を指す仕様書の「関連コード」を同じ PR で直す。`spec-command-coverage.test.ts` が見つける |
| V. 正直な証拠 | 変更前に失敗する smoke は「前から失敗」と書く。確かめていないものは NOT VERIFIED |
| VI. 範囲を守る | 不具合を見つけても直さず報告する。`MAGINALIA_IDE/plan` に矛盾する記述は、検索した範囲では無い（research.md R7） |

設計後の再確認：同じ結果。

## Project Structure

```text
specs/003-main-ts-modularization/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md, tasks.md
└── checklists/requirements.md

apps/desktop/src/
├── main.ts                    # 組み立てだけ
├── smoke/                     # M1：本体側の smoke の配線
├── app-shell/                 # M2〜M4：窓、通信の窓口、役割ごとの通信
├── main-size.test.ts          # 2 つの main.ts の行数の上限（FR-009）
└── renderer/
    ├── main.ts                # 組み立てだけ
    └── shell/                 # R1〜R5：画面側の部品
```

**Structure Decision**: 新しいパッケージは作らない。`features/` は利用者向けの機能、`app-shell/` と `renderer/shell/` は本体の骨組み、と分ける。今ある `*-smoke.ts` 15 本や古いファイルは移さない（差分が大きくなり、並行する作業とぶつかるため）。外向きの接点を増やさないので `contracts/` は作らない。

## 段と順番

| 段 | 内容 | 本体側／画面側の見込み | 始められる時 |
|---|---|---|---|
| M1 | smoke の配線、行数の上限のテスト | 本体側 2,392 行（試して確認済み） | すぐ |
| M2 | 起動画面、終了時の保存、通信の窓口 | 本体側 約 1,950 行 | M1 の後 |
| M3 | 役割ごとの通信（ファイル、Research Table、書き出し、履歴、MOD、Collector、初回設定） | 本体側 1,300 行以下 | M2 の後 |
| R1 | 画面の HTML、初回設定の画面、本体を呼ぶ口 | 画面側 約 5,900 行 | M1 の後（M2・M3 と並行できる） |
| R2 | プロパティ、履歴の表示、タブ | 画面側 約 5,600 行 | R1 の後 |
| R3 | エクスプローラー、Research Table、Project の作成 | 画面側 約 4,600 行 | R2 の後 |
| R4 | コマンドの登録 | 画面側 3,800 行以下 | R3 の後 |
| M4・R5 | レビュワー、本棚、検索 | 本体側 900 行以下、画面側 3,300 行以下 | 004 と 005 が main に入った後 |

段ごとに、前の段の PR が main に入ってから、最新の main で始める。積み上げた PR にはしない。

一番気をつけるのは R3。状態を多くの場所で共有しているため、先に状態だけを 1 つの部品にまとめ、次に表示、最後に操作を移す。R3 の PR が大きくなりすぎるときは、エクスプローラー、Research Table、Project の作成の 3 つに分けてよい。

## Complexity Tracking

なし。
