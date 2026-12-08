# ライブラリ索引（Library Index、プロジェクトをまたぐ横断検索）

- 機能の略称：LIX（要件 ID の接頭辞）
- 追加バージョン：v0.2.15
- 計画：Issue #45（プロジェクトをまたぐ索引・横断検索）。plan/24（D040〜D046・D057・D058・D061〜D066）との照合は未実施（plan の正本は PC の MAGINALIA_IDE にあり、このスレッドからは読めなかった）。0.2.9〜0.2.15 の版番号は仮（plan/31 の版の表に行が無い、PO 確認待ち）。
- 方針（PO 2026-12-07）：UI は最小限で、すべてコマンドパレットから実行できればよい。
- 実装ブランチ：`claude/project-thread-aia75x`（#165 の上に積む PR）。作りかけは #165 の a3e995b。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-LIX-01 控えの置き場所 | 索引は正本ではなく作り直せる控え。この PC のアプリの保存領域 `userData/library-index/index.v1.json` に置く。Project・Workdesk・Shelf には書かない（バックアップの対象外）。原子的に書き、読めない・壊れたファイルは `index.v1.json.corrupt-<日時>` に退避して作り直す。新しい版のファイルは上書きせず、その回は索引をメモリだけに持つ | 2026-12-07（エージェント案、要確認） |
| D-LIX-02 対象 | 本棚（Private Shelf）の本と引用、Workdesk に登録した Project と開いている Project の Markdown（隠しフォルダ・node_modules・リンクは読まない）、引用の使用箇所（行番号つき）、`.maginalia/bibliography.json` の手入力の参考文献、`.maginalia/knowledge/*` の取り込んだ資料。Workdesk の Web クリップは今のコードに保存先が無いので対象外。ネットには出ない | 2026-12-07（エージェント案、要確認） |
| D-LIX-03 読めない元 | 読めない元（本棚が未設定、Project のフォルダが無いなど）は「読めなかった」と理由を記録して飛ばし、残りを索引する。検索画面の上に表示する | 2026-12-07（エージェント案、要確認） |

## 要件

| 要件ID | 概要 |
| --- | --- |
| LIX-01 | 索引ファイル v1：検査付きの読み込み（版・大きさ 64 MiB・件数 5 万）、D-LIX-01 の退避と作り直し、開いている Project が索引に無ければ作り直す |
| LIX-02 | 索引の作成（D-LIX-02・03）：読むだけで書かない。Format v0.1 の引用の非公開メモはスナップショットの記録から補う。Reviewer の annotationId も引用の別名として持ち、使用箇所と結びつける。引用には使っている Project 名、使用箇所には引用の文・本・著者を載せる |
| LIX-03 | 検索：言葉の AND、`"…"` で語句、NFKC・大文字小文字を無視、ISBN のハイフンを無視。欄で絞る `title: author: publisher: year: isbn: url: quote: memo: page: project: path: text: kind:`（日本語の別名あり、`kind:` は 本・引用・文書・使用箇所・参考文献・資料）。結果は最大 200 件を表示し、総数を示す |
| LIX-04 | パレット「ライブラリ索引で探す…」（`maginalia.libraryIndex.search`）と「ライブラリ索引を作り直す」（`maginalia.libraryIndex.rebuild`）。検索ダイアログで、開いている Project の文書と使用箇所は「開く」でその行に移る |
| LIX-05 | 独立モジュール `features/library-index`（manifest・shared は純粋）。IPC 2 本（送り主の確認あり、パスはレンダラーに渡さない）。main.ts・preload・renderer/main.ts への追加は登録だけ |

## 確認

- 自動テスト：`src/features/library-index/library-index.test.ts`（13 件）と preload-api（計 21 件 PASS、2026-12-08）。
- 実 Electron スモーク `test/library-index-smoke.mjs`（`npm run smoke:library-index`）22/22 PASS（Linux、2026-12-08）：パレットから開く、本棚と開いている Project から作る、`author:`・ハイフン付き `isbn:`・語句・`kind:参考文献`・資料の本文・`memo:`＋`page:`、隠しフォルダは出ない、使用箇所の行番号、引用に使っている Project 名、「開く」、作り直しで新しい文書が出る、壊れた控えの退避と作り直し、Project のファイルは変わらない、新しい版の控えは上書きしない。
- Workdesk に登録した、開いていない Project の索引：単体テストのみ（実 Electron は NOT VERIFIED）。
- Windows 実機：未確認（handoff-0.2.15 の実機ノート）。

## 既知の制限・範囲外

- 結果から引用を挿入する操作、開いていない Project の文書を開く操作は無い（結果は見るだけ）。
- 索引は検索のたびには作り直さない。ファイルを変えたら「作り直す」（開いている Project が索引に無いときだけ自動で作る）。
- 新しい版の控えがあるときは、その回の索引をメモリだけに持つことを画面では知らせない。
- 開発中に見つけて直した不具合：コマンドの `when: "true"` が条件式として解釈されず、パレットに出ていなかった（a3e995b）。main プロセスが ES モジュールの writing-core を require して `npm run build` が TS1479 で止まっていた（a3e995b）。
