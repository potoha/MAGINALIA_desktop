# 選んだ文を Shelf に追加・Project の文書の一部を挿入（#71）

- 機能の略称：SHC（Shelf に追加・Shelf の引用の訂正）、PEX（Project の文書の一部）
- 追加バージョン：v0.2.10
- 計画：Issue #71（[UX] MD 選択範囲の Shelf 登録と Project 部分引用ダイアログの改善）。plan/31 の次の候補として 2026-12-07 に着手（plan/31 との照合は PC の plan を読めてから）。
- 実装ブランチ：`claude/project-thread-lzbn5w`（0.2.9 の上に積む）
- 方針（PO 2026-12-07）：UI は最低限で、コマンドパレットから叩ければよい。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-SHC-01 書き込みの経路 | 新しい Shelf の書き手を作らない。Collector と同じ `commitShelfQuoteWithNativeLock`（Shelf v0.4、Windows の名前付きミューテックス、要求のジャーナル）で書く。Shelf の同一性の確認と書き込みの調整は Reviewer の取り込みと同じ（`getReviewerShelfWriteCoordination`） | 2026-12-07（エージェント案、要確認） |
| D-SHC-02 出典の種類 | URL を必須とするのは Collector から来た引用だけ。Desktop で足す引用は URL が無くてもよく、そのときは題を必須にし、`source.kind: bookwithoutisbn` で記録する。URL をでっち上げない。共有の書き手は、Desktop が明示したとき（`allowMissingUrl`）だけ URL なしを受ける | 2026-12-24（PO 決定。題の必須と記録の種類はエージェント案） |
| D-SHC-06 引用の誤りを直す場所 | Reviewer から来た引用は Reviewer で直す（Reviewer → Shelf の一方通行）。Reviewer を通らない引用（Collector の Web の引用、Desktop で足した引用）は Shelf にしか記録が無いので、Shelf の記録をその場で直す | 2026-12-24（一方通行は PO 決定、その場で直す範囲はエージェント案） |
| D-SHC-03 メモの置き場所 | ダイアログの「メモ」は `privateMemo`（Reviewer の承認と同じ）。Collector の既定の `comment` は使わない | 2026-12-07（エージェント案、要確認） |
| D-SHC-04 元の場所の記録 | 共有の書き手は `location`・`deviceMetadata` を受けないため、元の Project・ファイル・位置は記録しない（契約を変えずに持てる場所が無い）。D-SHC-02 と同じ設計で扱う | 2026-12-07（範囲外） |
| D-SHC-05 二重の操作 | 同じ内容を同じ分（YYYYMMDDHHMM）の中で送り直したら同じ要求（要求 ID は内容と日時の SHA-256）として扱い、2 件目を作らない。分が変われば別の引用として登録する | 2026-12-07（エージェント案、要確認） |
| D-PEX-01 固定（Static）の写し方 | 選んだ範囲の Markdown をそのまま、空行で区切った独立の段落として写す。印やコメントは付けない（元の文書を直しても変わらない） | 2026-12-07（エージェント案、要確認） |
| D-PEX-02 部分同期 | 今の同期ブロックの印（`<!-- maginalia:synced-block v1 {"target":…} -->`）は文書全体しか指せない。範囲だけを同期するには印の形式を変える必要があり、ADR が要るので今は扱わない（ダイアログには「まだ使えません」と出す） | 2026-12-07（範囲外、要 PO 判断） |
| D-PEX-03 写せない範囲 | 文書の先頭の情報（`---` で囲んだ部分）と、同期ブロックの印を含む範囲は写さない（写すと生きた参照になり、循環もありうる） | 2026-12-07（エージェント案、要確認） |

## 要件

### SHC-01 コマンドと右クリック
- 受け入れ条件：`maginalia.shelf.addSelection`（選んだ文を Shelf に追加…）がパレット（本棚・追加・登録・保存 などの検索語）と、選択中の右クリックにある。何も選んでいない・空白だけのときは案内して何もしない。
- 関連コード：`features/shelf-capture/manifest.ts`（`SHELF_CAPTURE_COMMANDS`、`SHELF_CAPTURE_MENU`）、`features/shelf-capture/renderer/register.ts`（`registerShelfCapture`）
- テスト：`features/shelf-capture/shelf-capture.test.ts`、`test/shelf-capture-smoke.mjs`。NOT VERIFIED：案内が画面に出ること、実際の右クリックの面（実アプリで何も選ばずに実行し、文を選んで右クリックする）

### SHC-02 ダイアログ
- 受け入れ条件：選んだ文を読み取り専用で出し、出典の URL・題・著者（、で区切る）・メモを入れる。URL も題も無いとき、URL が http/https でないときは閉じずに理由を出す。Ctrl+Enter で追加、Escape・キャンセルでは何もしない。閉じたらエディタにフォーカスを戻す。選んだ文はダイアログを開く前に読むので、開いている間の編集は影響しない。原稿は変えない。
- 関連コード：`features/shelf-capture/renderer/capture-dialog.ts`（`openCaptureDialog`）、`features/shelf-capture/renderer/register.ts`（`registerShelfCapture`）、`features/shelf-capture/shared/capture.ts`（`validateCapture`）
- テスト：`features/shelf-capture/shelf-capture.test.ts`、`test/shelf-capture-smoke.mjs`。NOT VERIFIED：実際のダイアログで Escape キーが取り消しになること、フォーカスがエディタに戻ること（実アプリでダイアログを開いて確かめる）

### SHC-03 書き込み
- 受け入れ条件：D-SHC-01 の経路で、出典の Book（既存の同じ URL の Book があれば再利用。URL が無いときは SHC-06）と Annotation（`quote` は選んだ文、改行は LF）を 1 件ずつ作る。main は送られてきた内容を検証し直し、知らない項目・パスは受けない。送り手は main の窓だけ。
- 関連コード：`features/shelf-capture/main/shelf-capture-main.ts`（`createShelfCaptureHandler`、`registerShelfCaptureMain`）、`shelf-write-coordination.ts`（`commitShelfQuote`）、`main.ts`（`registerShelfCaptureMain`、`commitShelfQuoteWithNativeLock`、`isLiveMainWindowSender`）
- テスト：`features/shelf-capture/shelf-capture.test.ts`。NOT VERIFIED：Windows の名前付きミューテックスでの書き込みと、main の窓以外からの呼び出しが実アプリで断られること（Windows の実アプリで引用を 1 件追加して Shelf のファイルを見る）

### SHC-04 失敗とフィードバック
- 受け入れ条件：成功したときだけ「Shelf に追加しました」（すでにあれば「二重には登録していません」）。Shelf が未設定・確かめられない・ほかのアプリが書き込み中・書き込み失敗は、それぞれの理由を出し、成功とは出さない。成功の後に Shelf の一覧を更新する。
- 関連コード：`features/shelf-capture/renderer/register.ts`（`showShelfCaptureNotice`）、`features/shelf-capture/main/shelf-capture-main.ts`（`createShelfCaptureHandler`）、`renderer/main.ts`（`registerShelfCapture`）
- テスト：`features/shelf-capture/shelf-capture.test.ts`、`test/shelf-capture-smoke.mjs`。NOT VERIFIED：追加の後に Shelf の一覧が画面で更新されること（Windows の実アプリで追加して本棚を見る）

### SHC-05 独立モジュール
- 受け入れ条件：`features/shelf-capture/`。renderer・main・preload からの登録はそれぞれ 1 か所。shared は DOM・Node に依存しない。
- 関連コード：`features/shelf-capture/renderer/register.ts`（`registerShelfCapture`）、`renderer/main.ts`（`registerShelfCapture`）、`main.ts`（`registerShelfCaptureMain`）、`preload-api.ts`（`createShelfCapturePreloadApi`）
- テスト：`features/shelf-capture/shelf-capture.test.ts`

### SHC-06 URL の無い出典
- 受け入れ条件：URL を空にして題を入れると追加できる。Book と注釈は `bookwithoutisbn` で、`url` を持たない。題と著者がまったく同じ、URL・ISBN・元の資料の無い Book があれば再利用し、無ければ新しく作る。Collector の受け口と共有の書き手は、従来どおり URL の無い要求を断る。
- 関連コード：`spec/shelf-book.schema.json`・`spec/shelf-annotation.schema.json`（`bookwithoutisbn` は ISBN も URL も無くてよい。Book は `title` が必須）、`shelf-write-core.ts`（`matchShelfBookWithoutLocator`）、`shelf-write-coordination.ts`
- テスト：`features/shelf-capture/shelf-capture.test.ts`
- 既知の制限：旧版の MAGINALIA はこの記録を形式違反として読み飛ばす（ファイルは変えない）。

### SHC-07 引用の誤りを直す
- 受け入れ条件：
  - `maginalia.quote.correctAtCursor`（この引用の誤りを直す…。原稿の引用の上。パレットと右クリック）と `maginalia.shelf.correctSelected`（本棚で選んだ引用の誤りを直す…）がある。
  - Reviewer から来た引用は REV-59 で Reviewer を開く。Shelf の記録は書き換えない。
  - それ以外の引用は、引用文・ページ・メモを直すダイアログを開く。引用文は空にできない。ページは 1 以上の数字か空。
  - 書き込みは Shelf の排他の中で行い、ダイアログを開いたときの記録と同じ内容のときだけ置き換える。その間に変わっていれば何も書かず、そのことを伝える。注釈の ID は変えない。元の書き込みの受領記録も合わせるので、Collector が同じ要求を送り直しても 2 件目はできず、古い本文にも戻らない。
  - 原稿のファイルは変えない。直した後に Shelf の一覧を更新する。
- 関連コード：`features/quote-correction/manifest.ts`（`QUOTE_CORRECTION_COMMANDS`）、`features/quote-correction/renderer/register.ts`（`registerQuoteCorrection`）、`features/quote-correction/renderer/correction-dialog.ts`（`openCorrectionDialog`）、`features/quote-correction/shared/correction.ts`（`validateCorrection`）、`features/quote-correction/main/quote-correction-main.ts`（`createQuoteCorrectionHandlers`）、`shelf-quote-correction.ts`（`correctShelfQuote`）、`shelf-annotation-replace.ts`（`replaceShelfAnnotationUnderJournal`）
- テスト：`shelf-quote-correction.test.ts`、`features/quote-correction/quote-correction.test.ts`、`test/quote-correction-smoke.mjs`。NOT VERIFIED：実アプリで Reviewer がその引用を開くこと、右クリックの画面、直した後に一覧と原稿の表示が変わること、Windows のミューテックスでの書き込み（Windows の実アプリで引用を直して確かめる）
- 既知の制限：直せるのは引用文・ページ・メモ。題・著者など本の情報は対象外（文献目録の「参考文献を見る・直す…」は Project ごとの上書き）。古い形式（v0.1〜）の記録と `.json` 以外のファイルは直せない。一部だけ切り出した引用は、本文が変わると範囲の選び直しが要ることがある（QIN-02）。

### PEX-01 コマンド
- 受け入れ条件：`maginalia.project.insertExcerpt`（Project の文書の一部を挿入…）が、Project を開いて文書を編集しているときにパレット（一部・抜粋・文書・写す など）にある。
- 関連コード：`features/project-excerpt/manifest.ts`（`PROJECT_EXCERPT_COMMANDS`）、`features/project-excerpt/renderer/register.ts`（`registerProjectExcerpt`）
- テスト：`features/project-excerpt/project-excerpt.test.ts`、`test/project-excerpt-smoke.mjs`

### PEX-02 ダイアログ
- 受け入れ条件：今の文書以外の Project の Markdown を一覧から選ぶ。中身を読み取り専用のスクロールできる欄に出し、マウスか Shift＋矢印で連続した範囲を選ぶ。挿入される文の見本を出す。「固定」「部分同期（まだ使えません）」を出す。Ctrl+Enter で挿入、Escape・キャンセルでは何もしない。読み込みは同期ブロックと同じ解決（開いている未保存の文書が優先）。
- 関連コード：`features/project-excerpt/renderer/excerpt-dialog.ts`（`openExcerptDialog`）、`renderer/main.ts`（`registerProjectExcerpt`、`projectSyncedSourceResolver`）
- テスト：`features/project-excerpt/project-excerpt.test.ts`、`test/project-excerpt-smoke.mjs`。NOT VERIFIED：今の文書と Markdown 以外が一覧に出ないこと、開いている未保存の文書が優先されること、欄のスクロール、マウスと Shift＋矢印の選択（実アプリで別の文書を保存せずに直してから選ぶ）。実キーの Escape が取り消しになることも NOT VERIFIED

### PEX-03 挿入
- 受け入れ条件：ダイアログを開く前のカーソル（または選択）の位置に、D-PEX-01 のとおり独立の段落として入れる。開いている間に原稿が変わった・別の文書に切り替わったときは入れない。1 回の元に戻すで戻る。元の文書は変えない。D-PEX-03 の範囲は断る。
- 関連コード：`features/project-excerpt/renderer/register.ts`（`registerProjectExcerpt`）、`features/project-excerpt/shared/excerpt.ts`（`planStaticExcerpt`、`checkExcerpt`）
- テスト：`features/project-excerpt/project-excerpt.test.ts`、`test/project-excerpt-smoke.mjs`。NOT VERIFIED：1 回の元に戻すで戻ること、元の文書のファイルが変わらないこと（実アプリで挿入してから Ctrl+Z を 1 回押す）

### PEX-04 独立モジュール
- 受け入れ条件：`features/project-excerpt/`。Electron・Node を読み込まない。renderer からの登録は 1 か所。
- 関連コード：`features/project-excerpt/renderer/register.ts`（`registerProjectExcerpt`）、`renderer/main.ts`（`registerProjectExcerpt`）
- テスト：`features/project-excerpt/project-excerpt.test.ts`

## 既知の制限
- 元の場所の記録（D-SHC-04）、部分同期（D-PEX-02）は設計の承認待ち。
- Shelf への実際の書き込みは Windows の名前付きミューテックスが要るため、Linux のコンテナでは失敗の表示までしか確かめていない（書き手そのものは一時 Shelf で単体テスト）。Windows 実機は NOT VERIFIED。
- #39（エディタ以外の面の選択の取り込み）とはまだつないでいない。
