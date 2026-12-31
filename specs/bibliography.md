# 参考文献の確認・修正・手入力（Bibliography）

- 機能の略称：BIB（要件 ID の接頭辞）
- 追加バージョン：v0.2.13
- 計画：Issue #57（H.7 Bibliography View の残り：書誌の確認と修正、手で追加する参考文献、不足の見える化。自動生成の参考文献はそのまま）。plan/31・plan/22 との照合は未実施（PC の plan を読む許可待ち。コーディネーター指示で #57 → #76 → #45 の順、2026-12-07）。
- 方針（PO 2026-12-07）：UI は最小限で、すべてコマンドパレットから実行できればよい。UI/UX は機能が出揃ってから刷新する。
- 実装ブランチ：`claude/project-thread-lzbn5w`（PR #165）

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-BIB-01 保存先 | 開いている Project の `.maginalia/bibliography.json`（書き出しプリセットと同じ扱い：原子的な書き込み、壊れたら `.corrupt-<日時>` に退避、新しい版のファイルは上書きしない）。Shelf の記録は書き換えない | 2026-12-07（エージェント案、要確認） |
| D-BIB-02 書誌の修正 | Shelf がくれた出典の書誌を、出典 ID ごとに「この Project での値」として上書きする。直した欄だけを置き換え、空の欄は Shelf の値のまま。「Shelf の値に戻す」で消せる | 2026-12-07（エージェント案、要確認） |
| D-BIB-03 手で追加した参考文献 | 「書き出しに入れる」がオンの項目は、この Project のどの文書の書き出し・参考文献の更新でも参考文献の一覧に入る（引用が無い文書にも入る）。項目ごとにオフにできる | 2026-12-07（エージェント案、要確認） |
| D-BIB-04 不足の基準 | 本・小冊子：題名・著者・出版者・発行年。Web：題名・URL。その他：題名・著者 | 2026-12-07（エージェント案、要確認） |

## 要件

| 要件ID | 概要 |
| --- | --- |
| BIB-01 | 参考文献のファイルの契約（`shared/schema.ts`）：版・出典ごとの修正・手で追加した項目（`manual:<32 桁>`、種類、書き出しに入れるか、題名・著者・出版者・発行年・URL）。読むたびに検査し、制御文字・http(s) 以外の URL・不正な ID は落とす |
| BIB-02 | 修正と手で追加した項目を、プレビュー・「Refresh References」・書き出しが使う引用の解決結果に当てる（`renderer/bibliography-service.ts` の `apply`）。参考文献の一覧と、引用の出典表示の両方に効く。読み込みに失敗したら何も変えない |
| BIB-03 | 「参考文献の不足を確かめる」（`maginalia.bibliography.check`）：今の文書の出典と手で追加した項目のうち、D-BIB-04 の欄が欠けているものを一覧にし、選ぶとその場で直せる |
| BIB-04 | 「参考文献を見る・直す…」（`maginalia.bibliography.edit`）と「参考文献を手で追加…」（`maginalia.bibliography.addManual`）。題名か URL の無い手入力は断る。項目は直す・書き出しから外す・消すができる。原稿の Markdown は変えない |
| BIB-05 | IPC 2 本（`maginalia:bibliography:load` / `save`）は送り主を確かめ、projectId とデータだけを受け、パスを受け渡さない。独立モジュール `features/bibliography`。アプリ本体への追加は登録の 1 行ずつ（`main.ts`・`preload-api.ts`・`renderer/main.ts`）と、解決結果に当てる 3 か所の包み |

## 確認

- 自動テスト：`src/features/bibliography/bibliography.test.ts`（8 件：ファイルの往復・不正値の除去・新しい版、修正と手入力の当て方、不足の判定、renderer の当て方と失敗時の素通し、保存・退避・新しい版を上書きしない、IPC の拒否、preload が余計な欄を送らない、manifest）。features・renderer の単体テスト 1517 件 PASS、vitest 全体の失敗は既知の 46 件のみ。
- 実 Electron スモーク `test/bibliography-smoke.mjs`（`npm run smoke:bibliography`）14/14 PASS（Linux、2026-12-07）：手で追加（題名・URL なしは断る）→ 保存先 → 不足の一覧（出版者が足りない）→ 直す → 不足なし → Markdown の書き出しの参考文献に入る → 原稿は変わらない → 書き出しから外す → 消す。
- Shelf の出典の書誌修正は、コンテナに Shelf が無いため単体テストのみ。Windows 実機：未確認（handoff-0.2.13 の実機ノート）。

## 既知の制限

- 修正は Project ごと。ほかの Project や Shelf そのものには反映しない（Shelf を直すには共有の書き手の設計が要る）。
- 書式は従来どおり 1 種類（引用スタイルの切り替えは無い）。
- 引用の無い文書でも、書き出しに入れる手入力の項目があれば参考文献の一覧が付く（D-BIB-03）。

## 対応

| ID | 関連コード | テスト |
| --- | --- | --- |
| BIB-01 | `features/bibliography/shared/schema.ts`（`parseBibliographyFile`、`validateBibliographyFile`、`cleanFields`） | `features/bibliography/bibliography.test.ts` |
| BIB-02 | `features/bibliography/shared/apply.ts`（`applyBibliography`、`correctedSource`）、`features/bibliography/renderer/bibliography-service.ts`（`createBibliographyService`）、`renderer/main.ts`（`bibliographyService`、`previewApi`、`getReferencesApi`、`getExportApi`） | `features/bibliography/bibliography.test.ts`、`test/bibliography-smoke.mjs`。NOT VERIFIED：Shelf の出典の修正が、実アプリのプレビュー・Refresh References・PDF と DOCX の書き出しに出ること（Shelf のある実アプリで確かめる）（スモークは `playwright-core` が無く、この PC では未実行） |
| BIB-03 | `features/bibliography/renderer/register.ts`（`listAndEdit`、`rows`、`editTarget`、`documentSources`）、`features/bibliography/shared/apply.ts`（`missingFields`）、`features/bibliography/manifest.ts`（`BIBLIOGRAPHY_COMMANDS`） | `features/bibliography/register.test.ts`、`features/bibliography/bibliography.test.ts`、`test/bibliography-smoke.mjs`。NOT VERIFIED：実アプリのダイアログでの操作（スモークは `playwright-core` が無く、この PC では未実行）。NOT VERIFIED：手で追加した項目をすべて一覧の対象にすることは満たしていない（「書き出しに入れる」がオフの項目は出ない。findings に記載） |
| BIB-04 | `features/bibliography/renderer/register.ts`（`addManual`、`editTarget`、`listAndEdit`）、`features/bibliography/renderer/bibliography-dialogs.ts`（`openEntryForm`、`openBibliographyList`） | `features/bibliography/register.test.ts`、`test/bibliography-smoke.mjs`。NOT VERIFIED：入力欄そのものの動きと、原稿の Markdown が変わらないこと（スモークは `playwright-core` が無く、この PC では未実行） |
| BIB-05 | `features/bibliography/main/bibliography-main.ts`（`registerBibliographyMain`、`createBibliographyHandlers`）、`features/bibliography/shared/ipc-contract.ts`（`BIBLIOGRAPHY_LOAD_CHANNEL`、`BIBLIOGRAPHY_SAVE_CHANNEL`）、`features/bibliography/shared/preload-api.ts`（`createBibliographyPreloadApi`）、`main.ts`（`registerBibliographyMain`）、`preload-api.ts`（`createBibliographyPreloadApi`）、`renderer/main.ts`（`registerBibliography`） | `features/bibliography/bibliography.test.ts` |
