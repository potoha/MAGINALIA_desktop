# ライセンス表記（AGPL-3.0-or-later、CLA なし、TRADEMARKS）

- 機能の略称：LIC（要件 ID の接頭辞）
- 追加バージョン：v0.2.0
- 状態：**下書き**。ユーザー確認前。「検証済み」は最終チェック後のみ付ける。
- 基準：決定は `D:\python\MAGINALIA_IDE\plan\09_DECISION_LOG.md`（D073）。実装は Desktop PR #112 で、`codex/mb-s8-b4-wiring` にマージ済み（2026-11-25 時点の先頭 `a2a1824`。`LICENSE` は AGPL）。
- 下の「関連コード」は、特記がない限り、リポジトリ直下（`codex/mb-s8-b4-wiring`）からのパス。

## 実装方針
- D073：0.2.x の Desktop のライセンスを AGPL-3.0-or-later とする。CLA（署名の仕組み）は 0.2.0 では導入しない。フォーク時のフォーク元の明記は依頼（強制ではない）、AGPL の著作権・ライセンス表示の保持は義務として区別する。ADR は未作成で、D073 は暫定。
- 0.1.x の MIT は変えない。MAGINALIA の名称・ロゴは AGPL の許諾対象外とし、`TRADEMARKS.md` に定める。
- 「実機」欄：この機能は文書とメタデータだけで、実機の操作は無い。インストーラに表示するライセンス画面は、文書に要件が無いため扱わない。

## 要件

### LIC-01 Desktop のライセンスは AGPL-3.0-or-later
- 受け入れ条件：
  - リポジトリ直下の `LICENSE` は GNU Affero General Public License v3 の全文になる。
  - `apps/desktop/package.json` ほか、公開パッケージの `license` は `AGPL-3.0-or-later`。
  - README の License 節は、0.2.0 以降が AGPL-3.0-or-later、0.1.x 以前が MIT（`LICENSE-MIT-0.1.txt`）であることを書く。
  - `NOTICE` は、0.2.0 以降が AGPL-3.0-or-later であること、0.1.x が MIT のままであること、名称・ロゴが許諾対象外であること、利用者のデータの所有権を主張しないことを書く。
  - 実機: 未確認
- 関連コード：`apps/desktop/package.json`；`packages/format/package.json`；直下の LICENSE、LICENSE-MIT-0.1.txt、NOTICE；直下の README の License 節
- テスト：NOT VERIFIED（文書とメタデータで、自動テストが無い。LICENSE の全文、各パッケージの `license` の値、README の License 節、NOTICE を読んで確かめる）
- 状態：検証済み（2026-11-25 最終チェック。LICENSE・NOTICE・package.json の実物で確認（AGPL-3.0-or-later）。基準・状態の記述は PR #112 マージ前のもの）
- 備考：基準ブランチでは `LICENSE` が MIT（`LICENSE:1`）、`NOTICE` が MIT（`NOTICE:6`）、`README.md` が MIT と書く。PR #112（Draft）がマージされるまで、この要件は基準ブランチでは満たされない。状態は基準ブランチの現状に合わせて「未着手」にした（PR #112 のブランチだけで見れば実装済み）。要確認 #1。

### LIC-02 貢献者同意（CLA 相当）を置く
- 受け入れ条件：
  - `CONTRIBUTING.md` は、PR を送ることで、マージされた部分の著作権を無償で譲渡し、著作者人格権を行使しないことに同意したものとみなす、と書く。あわせて、貢献が AGPL-3.0-or-later で公開されること、フォークが自由であることを書く。
  - `.github/PULL_REQUEST_TEMPLATE.md` に同意のチェックボックスがある。
  - CLA を自動で集めるツール（CLA Assistant などのワークフロー）は使わない（0.2.0）。
  - 実機: 未確認
- 関連コード：`CONTRIBUTING.md`；`.github/PULL_REQUEST_TEMPLATE.md`
- テスト：NOT VERIFIED（自動テストが無い。2 つの文書の同意文とチェックボックスを読み、CLA を集めるワークフローが無いことを `.github` で確かめる）
- 状態：検証済み（2026-11-25 最終チェック。CONTRIBUTING.md と PR テンプレートの実物で確認）
- 備考：PO 判断（2026-11-25、D075）で、D073 の「CLA なし」を改め、CONTRIBUTING の同意文とチェックボックスを CLA 相当として採用する。同意文の法的な有効性は未確認で、外部のコード貢献を受ける前に専門家の確認を推奨する（ADR 0020）。ブランチの履歴では CLA の自動化（`41f535f`）が追加され、後に外された（`d25e59d`）。

### LIC-03 TRADEMARKS（名称・ロゴの扱い）
- 受け入れ条件：
  - `TRADEMARKS.md` があり、保護対象を「MAGINALIA」「MAGINALIA Collector」などの製品名、MAGINALIA のロゴ、「beyond the Word.」の名称とロゴとして列挙する。
  - 許可なく使えるものとして、公式版を改変せずに再配布するときの公式の名称、事実を正確に述べる言及、レビュー・記事・論文・教育での紹介を挙げる。
  - 許可が必要なものとして、改変版・フォーク版の製品名・サービス名・ドメイン名・ロゴとしての使用、公式・提携・推奨の誤認を与える使い方、有償サポートなどでの名称・ブランドとしての使用を挙げる。
  - アイコンと名前を差し替えれば、改変版・フォーク版は AGPL-3.0-or-later の範囲で自由に再配布できると書く。
  - フォーク元の明記は「お願い（義務ではありません）」、AGPL の著作権表示・ライセンス表示の保持は「ライセンス上の義務」と書き分ける。
  - 問い合わせ先は GitHub Issues。
  - README と `NOTICE` が `TRADEMARKS.md` へリンクする。
  - 実機: 未確認
- 関連コード：`TRADEMARKS.md`；直下の README の License 節と NOTICE のリンク
- テスト：NOT VERIFIED（自動テストが無い。TRADEMARKS.md の項目と、README・NOTICE からのリンクを読んで確かめる）
- 状態：検証済み（2026-11-25 最終チェック。TRADEMARKS.md の実物で確認）
- 備考：基準ブランチに `TRADEMARKS.md` は無い。基準ブランチの `NOTICE` は商標を MIT の対象外とする表現（`NOTICE:7-12`）。

### LIC-04 Collector（別リポジトリ）の MIT の扱い
- 受け入れ条件：
  - `NOTICE` は、MAGINALIA Collector（別リポジトリ `potoha/MAGINALIA-Collector`）が MIT License であり、MAGINALIA に同梱された Collector の複製もそのライセンスを保つ、と書く。
  - 同梱の Collector の拡張機能と Host のライセンス表記（`LICENSE.txt`・`NOTICE.txt`・`NODE-LICENSE.txt`）が、`resources/collector-host/` に入る。
  - 実機: 未確認
- 関連コード：直下の NOTICE の Collector の段落；`apps/desktop/packaging/electron-builder.json`（`extraResources`）
- テスト：NOT VERIFIED（自動テストが無い。NOTICE の段落を読み、ビルドしたインストール先の `resources/collector-host` にライセンスの 3 ファイルがあることを確かめる）
- 状態：実装済み（このリポジトリの分。Collector リポジトリの表記は未確認）
- 備考：`NOTICE` の記述は PR #112 でこのブランチに入った。同梱ファイルの配置は基準ブランチで実装済み（INS-06）。

## 要確認（コードと文書の食い違い・文書にない点。仕様には書いていない）
1. 解決：PR #112 はこのブランチにマージ済み（`apps/desktop/package.json` も 0.2.0。2026-11-25 の最終チェックで実物を確認）。
2. 解決：PO 判断（2026-11-25、D075）で CLA 相当を採用。残りは同意文の法的有効性の確認。
3. 解決：ADR 0020 を MAGINALIA_IDE（PR #32）に作成。PO の確認待ち。
4. 新規ファイルへの SPDX ヘッダ（`CONTRIBUTING.md` の進め方 4）が実際に付いているかは、この調査では確認していない（`apps/desktop/src/*.ts` で `SPDX-License-Identifier` を含むファイルは 0 件）。要件にはしていない。
5. 商用ライセンスの提供（README.md）、`beyond the Word.` の権利者の表記（`NOTICE:3`「MADA 5sounds (go-on)」）は、D073 に書かれていない。要件にしていない。
6. インストーラや製品内にライセンスを表示する要件は、読んだ文書に無い。
