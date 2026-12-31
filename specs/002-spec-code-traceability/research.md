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

## R6. 変更前の基準（2026-12-31、main `cfe4ef4`）
- 型検査とパッケージのテストは成功。Desktop は 3,153 件中 12 件失敗、8 件スキップ。
  - 6 件：短縮名の一時フォルダ。長い名前にすると通る。
  - 4 件：改行コードの変換と推定。この作業では直さない。
  - 1 件：追跡していない古い索引。段階 1 で移す。
  - 1 件：負荷による不安定さ。再実行で通る。
- Reviewer の pytest と画面を通す検査は未実行。
