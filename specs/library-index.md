# ライブラリ索引（Library Index、プロジェクトをまたぐ横断検索）

- 機能の略称：LIX（要件 ID の接頭辞）
- 追加バージョン：v0.2.15
- 計画：Issue #45（プロジェクトをまたぐ索引・横断検索）。plan/24（D040〜D046・D057・D058・D061〜D066）との照合は未実施（plan の正本は PC の MAGINALIA_IDE にあり、このスレッドからは読めなかった）。0.2.9〜0.2.15 の版番号は仮（plan/31 の版の表に行が無い、PO 確認待ち）。
- 方針（PO 2026-12-07）：UI は最小限で、すべてコマンドパレットから実行できればよい。→ PO 2026-12-08（Windows 実機ノートのコメント）：「開けるものと開けないものがあった。検索結果の UI はきちんと作ってください。詳細検索機能もつけてください。」→ LIX-06〜08。
- 実装ブランチ：`claude/project-thread-aia75x`。最初の版は PR #166（dev0.2.x にマージ済み）。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-LIX-01 控えの置き場所 | 索引は正本ではなく作り直せる控え。この PC のアプリの保存領域 `userData/library-index/index.v1.json` に置く。Project・Research Table・Shelf には書かない（バックアップの対象外）。原子的に書き、読めない・壊れたファイルは `index.v1.json.corrupt-<日時>` に退避して作り直す（退避できないときは上書きせず、その回は索引をメモリだけに持つ）。新しい版のファイルは上書きせず、その回は索引をメモリだけに持つ | 2026-12-07（エージェント案を PO が承認 2026-12-08、実機ノート d1） |
| D-LIX-02 対象 | 本棚（Private Shelf）の本と引用、Research Table に登録した Project と開いている Project の Markdown（隠しフォルダ・node_modules・リンクは読まない）、引用の使用箇所（行番号つき）、`.maginalia/bibliography.json` の手入力の参考文献、`.maginalia/knowledge/*` の取り込んだ資料。Research Table の Web クリップは今のコードに保存先が無いので対象外。ネットには出ない | 2026-12-07（エージェント案を PO が承認 2026-12-08、実機ノート d2） |
| D-LIX-03 読めない元 | 読めない元（本棚が未設定、Project のフォルダが無いなど）は「読めなかった」と理由を記録して飛ばし、残りを索引する。検索画面の上に表示する | 2026-12-07（エージェント案を PO が承認 2026-12-08、実機ノート d3） |
| D-LIX-04 変化の見つけ方 | 検索のたびに（2 秒に 1 回まで）、本棚の中身と各 Project の Markdown・参考文献・資料の名前・大きさ・更新時刻だけを見て、索引を作ったときと違えば作り直す。中身は読まない | 2026-12-10（エージェント案、h4 の対策） |
| D-LIX-05 結果から挿入 | 結果から原稿へ引用を挿入する操作は作らない（d4「UI 刷新の後」）。代わりに引用文・書誌のコピーを置く | 2026-12-08（PO、実機ノート d4） |

## 要件

| 要件ID | 概要 |
| --- | --- |
| LIX-01 | 索引ファイル v1：検査付きの読み込み（版・大きさ 64 MiB・件数 5 万）、D-LIX-01 の退避と作り直し、開いている Project が索引に無ければ作り直す |
| LIX-02 | 索引の作成（D-LIX-02・03）：読むだけで書かない。Format v0.1 の引用の非公開メモはスナップショットの記録から補う。Reviewer の annotationId も引用の別名として持ち、使用箇所と結びつける。引用には使っている Project 名、使用箇所には引用の文・本・著者を載せる |
| LIX-03 | 検索：言葉の AND、`"…"` で語句、NFKC・大文字小文字を無視、ISBN のハイフンを無視。欄で絞る `title: author: publisher: year: isbn: url: quote: memo: page: project: path: text: kind:`（日本語の別名あり、`kind:` は 本・引用・文書・使用箇所・参考文献・資料）。結果は最大 200 件を表示し、総数を示す |
| LIX-04 | パレット「ライブラリ索引で探す…」（`maginalia.libraryIndex.search`）と「ライブラリ索引を作り直す」（`maginalia.libraryIndex.rebuild`）。検索ダイアログで、開いている Project の文書と使用箇所は「開く」でその行に移る |
| LIX-06 | 詳細検索：欄ごとの入力（すべての語・語句・含まない語・書名・著者・出版者・ISBN・引用の文・メモ・ページ・Project・ファイル名・本文・URL・発行年の範囲・種類の複数選択）が検索欄の式を書く（式からフォームにも戻せる）。式に `-語`・`-欄:値`（除外）、`year:1950..1970`（範囲）、`kind:本,引用`（いずれか）を追加。「検索の書き方」の説明 |
| LIX-07 | 検索結果の画面：種類ごとのタブと件数、並べ替え（関連・書名・発行年・Project とファイル）、見つかった語の強調（数字・ISBN・URL・年は除く）、種類の色、書誌・抜粋・場所の行、↓↑ で結果を移り Enter で開く、検索画面から「索引を作り直す」。すべての結果に操作か「開けない理由」：開いている Project の文書・使用箇所は「開く／その行を開く」、Research Table のほかの Project は「Project を開いて移動」、資料は「資料の一覧を開く」、参考文献は「参考文献を開く」、引用は「引用文をコピー」（出典つき）、本は「書誌をコピー」 |
| LIX-08 | 変化の自動検出（D-LIX-04）：作り直さなくても、追加・変更したファイルが次の検索で出る。理由は画面の索引の説明に出す |
| LIX-05 | 独立モジュール `features/library-index`（manifest・shared は純粋）。IPC 2 本（送り主の確認あり、パスはレンダラーに渡さない）。main.ts・preload・renderer/main.ts への追加は登録だけ |

## 確認

- 自動テスト：`src/features/library-index/library-index.test.ts`（20 件）と preload-api（計 28 件 PASS、2026-12-10）。features・renderer・preload の単体テスト 1619 件 PASS。
- 実 Electron スモーク `test/library-index-smoke.mjs`（`npm run smoke:library-index`）34/34 PASS（Linux、2026-12-10）。前の 22 件と Windows 後の修正 1 件に加えて：作り直さずに新しいファイルが出る、詳細検索が式を書き結果が出る、条件をクリア、種類のタブと件数、語の強調、`-kind:`、並べ替え、引用文のコピー、↓→Enter で開く、資料と参考文献の画面を開く。
- Windows 実機（2026-12-08、ビルド 64a2203、`0.2.15-result.json`）：自動 24 件すべて PASS、手 h1（パレットと索引の説明）・h2（欄で絞る検索と IME）PASS。h3（使用箇所の「開く」）FAIL → 5e9d536 でパスの区切りと Unicode の形の違いを吸収。h4（作り直しで新しいファイルが出る）FAIL → LIX-08 で作り直し自体を不要にした（原因は特定できていない）。→ LIX-02・03・05 を検証済みに。LIX-01・04 と LIX-06〜08 は Windows 未確認。
- Research Table のほかの Project を開いて移動：単体テストのみ（実 Electron は NOT VERIFIED。実機ノートで確認する）。

## 既知の制限・範囲外

- 結果から原稿へ引用を挿入する操作は無い（D-LIX-05）。Research Table に登録していない Project の文書は開けない（理由を表示する）。
- 本と引用を本棚の画面で開く操作は無い（本棚の画面に個別の引用を開く命令が無いため）。
- 新しい版の控えがあるときは、その回の索引をメモリだけに持つことを画面では知らせない。
- 開発中に見つけて直した不具合：コマンドの `when: "true"` が条件式として解釈されず、パレットに出ていなかった（a3e995b）。main プロセスが ES モジュールの writing-core を require して `npm run build` が TS1479 で止まっていた（a3e995b）。

## 対応

| ID | 関連コード | テスト |
| --- | --- | --- |
| LIX-01 | `apps/desktop/src/features/library-index/shared/model.ts`（`parseLibraryIndex`、`MAX_INDEX_FILE_BYTES`、`MAX_INDEX_ENTRIES`）、`apps/desktop/src/features/library-index/main/library-index-main.ts`（`createLibraryIndexHandlers`、`quarantine`、`loadCache`） | `apps/desktop/src/features/library-index/library-index.test.ts`、`apps/desktop/test/library-index-smoke.mjs`。最初の操作が作り直しのときの新しい版の保持は、テストが失敗する（対応管理の記録に残した）。NOT VERIFIED：書き込みの途中で止まった場合の原子性。確認方法は実機で書き込み中に終了させる |
| LIX-02 | `apps/desktop/src/features/library-index/main/builder.ts`（`buildLibraryIndex`、`shelfEntries`、`markdownEntries`、`listMarkdown`、`linkCitations`、`withRecordMemos`）、`apps/desktop/src/features/library-index/main/library-index-main.ts`（`projectList`）、`apps/desktop/src/features/library-index/renderer/register.ts`（`describeSummary`） | `apps/desktop/src/features/library-index/library-index.test.ts`、`apps/desktop/src/features/library-index/renderer/register.test.ts`、`apps/desktop/test/library-index-smoke.mjs` |
| LIX-03 | `apps/desktop/src/features/library-index/shared/model.ts`（`parseQuery`、`searchIndex`、`foldText`、`QUERY_FIELD_ALIASES`、`MAX_SEARCH_RESULTS`） | `apps/desktop/src/features/library-index/library-index.test.ts`、`apps/desktop/test/library-index-smoke.mjs` |
| LIX-04 | `apps/desktop/src/features/library-index/manifest.ts`（`LIBRARY_INDEX_COMMANDS`）、`apps/desktop/src/features/library-index/renderer/register.ts`（`registerLibraryIndex`）、`apps/desktop/src/renderer/main.ts`（`registerLibraryIndex`、`revealRange`） | `apps/desktop/src/features/library-index/renderer/register.test.ts`、`apps/desktop/test/library-index-smoke.mjs`。NOT VERIFIED：実際のエディタでカーソルが行へ移ること（偽の DOM は行番号の受け渡しまで）。確認方法は実機で「その行を開く」を押す |
| LIX-05 | `apps/desktop/src/features/library-index/manifest.ts`、`apps/desktop/src/features/library-index/shared/preload-api.ts`（`createLibraryIndexPreloadApi`）、`apps/desktop/src/features/library-index/shared/ipc-contract.ts`（`LIBRARY_INDEX_SEARCH_CHANNEL`、`LIBRARY_INDEX_REBUILD_CHANNEL`）、`apps/desktop/src/features/library-index/main/library-index-main.ts`（`registerLibraryIndexMain`、`isTrustedSender`）、`apps/desktop/src/main.ts`（`registerLibraryIndexMain`） | `apps/desktop/src/features/library-index/library-index.test.ts`。NOT VERIFIED：登録以外の追加が無いこと（差分を読んで確認） |
| LIX-06 | `apps/desktop/src/features/library-index/shared/presentation.ts`（`queryFromForm`、`formFromQuery`、`FORM_FIELDS`）、`apps/desktop/src/features/library-index/shared/model.ts`（`parseQuery`）、`apps/desktop/src/features/library-index/renderer/register.ts`（`SYNTAX_HELP`） | `apps/desktop/src/features/library-index/library-index.test.ts`、`apps/desktop/src/features/library-index/renderer/register.test.ts`、`apps/desktop/test/library-index-smoke.mjs`。NOT VERIFIED：フォームの見た目と日本語 IME。確認方法は実機の詳細検索 |
| LIX-07 | `apps/desktop/src/features/library-index/shared/presentation.ts`（`actionsOf`、`sortResults`、`highlight`、`viewOf`、`SORT_LABELS`）、`apps/desktop/src/features/library-index/renderer/register.ts`（`registerLibraryIndex`、`renderTabs`、`renderResults`、`moveFocus`）、`apps/desktop/src/features/library-index/renderer/library-index.css` | `apps/desktop/src/features/library-index/library-index.test.ts`、`apps/desktop/src/features/library-index/renderer/register.test.ts`、`apps/desktop/test/library-index-smoke.mjs`。NOT VERIFIED：種類の色などの見た目、実アプリで資料の一覧・参考文献・ほかの Project が実際に開くこと（テストは呼び出しまで）。確認方法は実機の結果の画面 |
| LIX-08 | `apps/desktop/src/features/library-index/main/library-index-main.ts`（`changedSince`、`CHECK_INTERVAL_MS`）、`apps/desktop/src/features/library-index/main/builder.ts`（`projectFingerprint`、`shelfFingerprint`）、`apps/desktop/src/features/library-index/renderer/register.ts`（`describeSummary`） | `apps/desktop/src/features/library-index/library-index.test.ts`、`apps/desktop/src/features/library-index/renderer/register.test.ts`、`apps/desktop/test/library-index-smoke.mjs`。本の ISBN だけを変えた場合は、テストが失敗する（対応管理の記録に残した）。NOT VERIFIED：Windows の実機での検出。確認方法は起動中にファイルを足して検索する |
