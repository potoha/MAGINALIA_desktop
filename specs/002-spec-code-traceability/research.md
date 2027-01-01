# Research

## R1. 記録場所
- **Decision**: 仕様書の「関連コード」「テスト」欄だけ。
- **Rationale**: PO の回答（clarify）。直す場所が 1 か所で、今の形を使える。
- **Alternatives**: 製品コードの ID コメント（2 か所になる）、生成した対応表（コメントが必要）。

## R2. 表で書かれた仕様書
- **Decision**: `bibliography` `citation-uses` `document-history` `knowledge-importer` `library-index` `writing-stats` は本文の表を変えず、末尾に `## 対応` の表を足す。
- **Rationale**: 受け入れ条件の本文を書き換えると、意味が変わるおそれがある。
- **Alternatives**: 見出し型に書き直す。

## R3. 記号の実在確認
- **Decision**: 指定ファイル内の単語一致。
- **Rationale**: 名前が消えた・変わったことは見つかる。TypeScript と Python を同じ方法で扱える。
- **Alternatives**: 構文解析（言語ごとに必要になる）。
- **限界**: コメントに名前が残ると見逃す。

## R4. 行番号の置き換え
- **Decision**: 仕様書のその行を書いたコミット（`git blame`）の版でファイルを開き、行を囲む記号名にする。
- **Rationale**: 今の版の行番号はずれている可能性がある。
- 今の版に記号が無ければ `findings.md` に書く。

## R5. 検査の置き場所
- **Decision**: `spec-command-coverage.test.ts` を広げ、読み取りは `scripts/spec-trace.mjs` に置く。
- **Rationale**: `requirementIds` と `TRACED_SPECS` がすでにある。CI の設定は無いので `npm test` で動かす。

## R6. 変更前の基準（2026-12-31、main `cfe4ef4`、長い一時フォルダ）
- 型検査：成功。
- パッケージ（format、repository-core、source-core、writing-core、exo-protocol、toolkit）のテスト：成功。
- Desktop：3,153 件中 3,139 成功、6 失敗、8 スキップ。
  - 4 件：作業コピーの改行コードが CRLF（findings.md）。この作業では直さない。
  - 1 件：追跡していない古い索引。T004 で移す。
  - 1 件：`git-transport.test.ts`。全体実行の負荷で失敗することがある。単独では 20 件すべて成功。
- Reviewer の pytest：540 成功、1 失敗、5 スキップ（Python 3.11.15）。失敗は findings.md。
- 短縮名（8.3）の一時フォルダで実行すると、`shelf-quote-correction` と `workdesk-projects` の 6 件が追加で失敗する。
- 画面を通す検査（`smoke:*`）は未実行。
