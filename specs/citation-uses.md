# 引用の使用箇所と Project の引用一覧（Cited by）／Shelf 検索と書き出しの不具合修正

- 機能の略称：CIT（引用の使用箇所）、FIX（#116 の不具合修正）
- 追加バージョン：v0.2.12
- 計画：Issue #46（Source/Quote の詳細と、使っている Project・ファイルへの移動）のうち、開いている Project の中の部分。Issue #116（UI 刷新と独立に直せる不具合）の残り。plan/31 との照合は未実施（PC の plan を読む許可待ち。コーディネーター指示で、開いている issue から UI 刷新以外の機能を選んで着手、2026-12-07）。
- 方針（PO 2026-12-07）：UI は最小限で、すべてコマンドパレットから実行できればよい。UI/UX は機能が出揃ってから刷新する。
- 実装ブランチ：`claude/project-thread-lzbn5w`（PR #165）

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-CIT-01 探す範囲 | 開いている Project の Markdown 文書だけ。登録したほかの Project をまたぐ一覧（#45 の索引）は後の版 | 2026-12-07（エージェント案、要確認） |
| D-CIT-02 読み方 | 同期ブロックと同じ読み手（開いていて保存前の文書は画面の内容、ほかはファイル）。新しい IPC・索引・データベースは作らない | 2026-12-07（エージェント案、要確認） |
| D-CIT-03 出典のまとめ方 | 書き出し・プレビューと同じ引用の解決（`resolveReferences`）で出典を調べ、出典の題名ごとにまとめる。Shelf に見つからない引用・Shelf を確かめられないときは別のまとまりにし、記録は消さない | 2026-12-07（エージェント案、要確認） |
| D-FIX-01 検索の正規化 | renderer の Shelf 検索の絞り込みを main と同じ NFKC＋小文字にする。ID（annotationId・sourceId）で一致したものは、欄の選び方にかかわらず残す | 2026-12-07 |

## 要件

| 要件ID | 概要 |
| --- | --- |
| CIT-01 | 「この引用を使っている文書を探す」（`maginalia.citations.findUses`）：カーソルの行の QuoteRef を、この Project のどの文書の何行目で使っているかを一覧にする。文中・段落・一部の別と、前後の文を示す。コマンドパレットと、引用の右クリック（`editor.quote-ref`）から実行できる |
| CIT-02 | 一覧の場所を選ぶと、Project の通常の開き方（`openFile`）で文書を開き、その引用にカーソルを置く。読んだ後に文書が変わっていたら、同じ印のいちばん近いものを探し、見つからなければそう知らせる |
| CIT-03 | 「Project の引用一覧（出典ごと）」（`maginalia.citations.list`）：全文書の引用を出典ごとにまとめ、件数・著者・引用の冒頭・ページを示す |
| CIT-04 | 壊れた先でも消さない：読めなかった文書、Shelf に見つからない引用、Shelf を確かめられないことを「確かめられなかったこと」として示し、文書と引用の記録は一切変えない |
| CIT-05 | 独立モジュール `features/citation-uses`（manifest・shared は純粋関数・renderer）。アプリ本体への追加は `renderer/main.ts` の登録 1 か所 |
| FIX-01 | Shelf 検索：main が一致させた結果を renderer が落とさない（NFKC で全角英字・半角カナも一致、ID 一致は残す）（#116 C7-1/C7-2） |
| FIX-02 | 書き出しに失敗したときの文言を原因別にする（他のアプリで開いている・権限・空き容量・読み取り専用・フォルダーが無い・パスが長い・変換部品を起動できない）。パスは文言に入れない。書き手が人に向けて書いた文言（PDF の時間切れなど）はそのまま（#116） |

## 確認

- 自動テスト：`src/features/citation-uses/citation-uses.test.ts`（5 件：印の走査・行・前後の文・壊れた印を飛ばす・使用箇所の絞り込み・出典ごとのまとめと見つからない引用・manifest）、`src/renderer/shelf-search-view.test.ts`（NFKC・ID 一致）、`src/export-error-message.test.ts`（4 件）。features・renderer・書き出し IPC の単体テスト 1533 件 PASS。
- 実 Electron スモーク `test/citation-uses-smoke.mjs`（`npm run smoke:citation-uses`）15/15 PASS（Linux、2026-12-07）：3 文書の Project を開く → 引用の上で使用箇所を探す（2 文書・行番号）→ 別の文書の引用へ移動 → 引用一覧（3 か所、文中の引用と前後の文）→ 文書が変わっていない → 引用の右クリックにコマンドがある。コンテナに Shelf が無いので、出典は「確かめられなかった」になるのが正しい結果。
- 既存の shelf スモーク・project-excerpt スモーク PASS。
- Windows 実機：未確認（handoff-0.2.12 の実機ノート）。

## #116 の確認結果（すでに直っていたもの）

- Markdown 書き出しの上書きは、すでに一時ファイル → rename（`export-ipc.ts` の `atomicWrite`）。
- PDF 書き出し（Vivliostyle）には、すでに準備・組版・印刷の時間制限がある（`export-pdf.ts` の `withTimeout`、既定 120 秒）。

## 既知の制限

- ほかの Project をまたぐ「使っている Project」の一覧は無い（#45 の索引が要る）。
- 出典の詳細画面（書誌の全項目）は無い。一覧の見出しに題名と著者だけを出す。
- 文書の数が多い Project では、実行のたびに全文書を読む（索引は持たない）。

## 対応

| ID | 関連コード | テスト |
| --- | --- | --- |
| CIT-01 | `features/citation-uses/renderer/register.ts`（`findUses`、`place`）、`features/citation-uses/shared/scan.ts`（`scanCitations`、`usesOf`、`contextAround`）、`features/citation-uses/manifest.ts`（`CITATION_USES_COMMANDS`、`CITATION_USES_MENU`） | `features/citation-uses/register.test.ts`、`features/citation-uses/citation-uses.test.ts`、`test/citation-uses-smoke.mjs`。NOT VERIFIED：実アプリのパレットと右クリックからの実行（スモークは `playwright-core` が無く、この PC では未実行） |
| CIT-02 | `features/citation-uses/renderer/register.ts`（`reveal`） | `features/citation-uses/register.test.ts`、`features/citation-uses/citation-uses.test.ts`、`test/citation-uses-smoke.mjs`。NOT VERIFIED：読んだ後に文書が変わった場合は満たしていない（対応するテスト 2 件が失敗。findings に記載）。実アプリで開いてカーソルが置かれること（スモークは `playwright-core` が無く、この PC では未実行） |
| CIT-03 | `features/citation-uses/renderer/register.ts`（`list`）、`features/citation-uses/shared/scan.ts`（`groupBySource`）、`features/citation-uses/renderer/citation-dialog.ts`（`openCitationDialog`） | `features/citation-uses/register.test.ts`、`features/citation-uses/citation-uses.test.ts`、`test/citation-uses-smoke.mjs`。NOT VERIFIED：本物の Shelf の出典でのまとめと、一覧の画面の見え方（Shelf のある実アプリで実行して目で見る） |
| CIT-04 | `features/citation-uses/renderer/register.ts`（`collect`、`unreadableProblems`、`list`、`findUses`）、`features/citation-uses/shared/scan.ts`（`UNRESOLVED_GROUP_TITLE`） | `features/citation-uses/register.test.ts`、`features/citation-uses/citation-uses.test.ts`、`test/citation-uses-smoke.mjs`。NOT VERIFIED：実アプリで文書と引用の記録が変わらないこと（スモークは `playwright-core` が無く、この PC では未実行） |
| CIT-05 | `features/citation-uses/manifest.ts`（`CITATION_USES_CATEGORY`）、`features/citation-uses/shared/scan.ts`（`scanCitations`）、`features/citation-uses/renderer/register.ts`（`registerCitationUses`）、`renderer/main.ts`（`registerCitationUses`） | `features/citation-uses/register.test.ts`、`features/citation-uses/citation-uses.test.ts` |
| FIX-01 | `renderer/shelf-search-view.ts`（`filterCanonicalShelfResults`）、`renderer/unified-search.ts`（`normalizeSearchText`） | `renderer/shelf-search-view.test.ts` |
| FIX-02 | `export-error-message.ts`（`describeExportWriteError`）、`export-ipc.ts`（`describeExportWriteError`） | `export-error-message.test.ts`。NOT VERIFIED：文言にパスが入らないことは満たしていない場合がある（対応するテスト 1 件が失敗。findings に記載） |
