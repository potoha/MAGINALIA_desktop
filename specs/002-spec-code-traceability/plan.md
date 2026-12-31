# Implementation Plan: 仕様書とコードの対応管理

**Branch**: `refactor/spec-kit-baseline` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

仕様書の「関連コード」「テスト」欄を 1 つの書き方にそろえ、壊れたら `npm test` が要件 ID を挙げて失敗するようにする。今ある対応表の検査を広げ、製品コードは変えない。

## Technical Context

**Language/Version**: TypeScript（Vitest）、Node の `.mjs`、Python（Reviewer のテスト）
**Primary Dependencies**: 追加しない
**Storage**: `specs/*.md`
**Testing**: `npm test`、`sidecars/reviewer` の pytest
**Target Platform**: Windows の開発機
**Project Type**: desktop app
**Performance Goals**: なし
**Constraints**: 製品コード・UI・コマンド ID を変えない。行番号を使わない
**Scale/Scope**: 有効な要件 423 件、仕様書 46 ファイル

## Constitution Check

| 原則 | 結果 |
|---|---|
| I. ローカル優先 | PASS。データに触れない |
| II. 原稿を壊さない | PASS。製品コードを変えない |
| III. 開発知識なしで使える | PASS。利用者向けの変更なし |
| IV. 仕様とコードを一緒に変える | PASS。この作業の目的そのもの |
| V. 正直な証拠 | テストが確かめる分だけ ID を書く。残りは NOT VERIFIED。状態を「検証済み」に上げない |
| VI. 範囲を守る | 食い違いは `findings.md` に記録し、直さない。`MAGINALIA_IDE/plan` に矛盾する記述は調べた範囲で無い |

設計後の再確認：同じ結果。

## Project Structure

```text
specs/002-spec-code-traceability/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── findings.md          # 実装中に作る
└── tasks.md             # /speckit-tasks で作る

apps/desktop/scripts/spec-trace.mjs, spec-trace.d.mts    # 読み取り、逆引き
apps/desktop/src/renderer/spec-command-coverage.test.ts  # 検査を広げる
specs/*.md, specs/index.md                               # 対応の記入
```

**Structure Decision**: 新しいパッケージは作らない。外向きの接点を増やさないので `contracts/` は作らない。

## 順番

0. 基準を取る（全テスト）
1. 古い索引を `docs/handoff/` へ移す、SYNC の索引漏れ、行番号の置き換え、`spec-trace.mjs` と検査
2. 原稿の保存：`basic-editing` `files-and-projects` `saved-versions` `document-history` `cm6-editor`
3. 引用：`quote-insertion` `citation-notation` `citation-uses` `bibliography` `links-and-synced-blocks` `reviewer`
4. 書架：`shelf-panel` `selection-capture` `reviewer-supplement` `library-index`
5. 同期：`git-sync`
6. 残り（`multi-project.md` の MPJ は対象外）

1 仕様書 = 1 コミット。段階 2〜5 はテストが無い要件にテストを足す。足したテストが今のコードで失敗したら、曲げずに `findings.md` へ書いて PO に聞く。マージは PO の承認後。

## Complexity Tracking

なし。
