# 選んだ文を Shelf に追加・Project の文書の一部を挿入（#71）

- 機能の略称：SHC（Shelf に追加）、PEX（Project の文書の一部）
- 追加バージョン：v0.2.10
- 計画：Issue #71（[UX] MD 選択範囲の Shelf 登録と Project 部分引用ダイアログの改善）。plan/31 の次の候補として 2026-12-07 に着手（plan/31 との照合は PC の plan を読めてから）。
- 実装ブランチ：`claude/project-thread-lzbn5w`（0.2.9 の上に積む）
- 方針（PO 2026-12-07）：UI は最低限で、コマンドパレットから叩ければよい。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-SHC-01 書き込みの経路 | 新しい Shelf の書き手を作らない。Collector と同じ `commitShelfQuoteWithNativeLock`（Shelf v0.4、Windows の名前付きミューテックス、要求のジャーナル）で書く。Shelf の同一性の確認と書き込みの調整は Reviewer の取り込みと同じ（`getReviewerShelfWriteCoordination`） | 2026-12-07（エージェント案、要確認） |
| D-SHC-02 出典の種類 | 今の共有の書き手は Web ページ（`source.kind: website`、http/https の URL が必須）だけを受ける。本（ISBN・ページ）を出典にするには共有の書き手の契約を広げる必要があり、設計の承認が要るので今は扱わない。URL の無い出典をでっち上げない | 2026-12-07（範囲外、要 PO 判断） |
| D-SHC-03 メモの置き場所 | ダイアログの「メモ」は `privateMemo`（Reviewer の承認と同じ）。Collector の既定の `comment` は使わない | 2026-12-07（エージェント案、要確認） |
| D-SHC-04 元の場所の記録 | 共有の書き手は `location`・`deviceMetadata` を受けないため、元の Project・ファイル・位置は記録しない（契約を変えずに持てる場所が無い）。D-SHC-02 と同じ設計で扱う | 2026-12-07（範囲外） |
| D-SHC-05 二重の操作 | 同じ内容を同じ分（YYYYMMDDHHMM）の中で送り直したら同じ要求（要求 ID は内容と日時の SHA-256）として扱い、2 件目を作らない。分が変われば別の引用として登録する | 2026-12-07（エージェント案、要確認） |
| D-PEX-01 固定（Static）の写し方 | 選んだ範囲の Markdown をそのまま、空行で区切った独立の段落として写す。印やコメントは付けない（元の文書を直しても変わらない） | 2026-12-07（エージェント案、要確認） |
| D-PEX-02 部分同期 | 今の同期ブロックの印（`<!-- maginalia:synced-block v1 {"target":…} -->`）は文書全体しか指せない。範囲だけを同期するには印の形式を変える必要があり、ADR が要るので今は扱わない（ダイアログには「まだ使えません」と出す） | 2026-12-07（範囲外、要 PO 判断） |
| D-PEX-03 写せない範囲 | 文書の先頭の情報（`---` で囲んだ部分）と、同期ブロックの印を含む範囲は写さない（写すと生きた参照になり、循環もありうる） | 2026-12-07（エージェント案、要確認） |

## 要件

### SHC-01 コマンドと右クリック
- 受け入れ条件：`maginalia.shelf.addSelection`（選んだ文を Shelf に追加…）がパレット（本棚・追加・登録・保存 などの検索語）と、選択中の右クリックにある。何も選んでいない・空白だけのときは案内して何もしない。
- テスト：`features/shelf-capture/shelf-capture.test.ts`、`test/shelf-capture-smoke.mjs`

### SHC-02 ダイアログ
- 受け入れ条件：選んだ文を読み取り専用で出し、出典の URL（必須）・題・著者（、で区切る）・メモを入れる。URL が無い・http/https でないときは閉じずに理由を出す。Ctrl+Enter で追加、Escape・キャンセルでは何もしない。閉じたらエディタにフォーカスを戻す。選んだ文はダイアログを開く前に読むので、開いている間の編集は影響しない。原稿は変えない。
- テスト：`test/shelf-capture-smoke.mjs`

### SHC-03 書き込み
- 受け入れ条件：D-SHC-01 の経路で、Web ページの Book（既存の同じ URL の Book があれば再利用）と Annotation（`quote` は選んだ文、改行は LF）を 1 件ずつ作る。main は送られてきた内容を検証し直し、知らない項目・パスは受けない。送り手は main の窓だけ。
- テスト：`shelf-capture.test.ts`（一時 Shelf に実際の書き手で書く）

### SHC-04 失敗とフィードバック
- 受け入れ条件：成功したときだけ「Shelf に追加しました」（すでにあれば「二重には登録していません」）。Shelf が未設定・確かめられない・ほかのアプリが書き込み中・書き込み失敗は、それぞれの理由を出し、成功とは出さない。成功の後に Shelf の一覧を更新する。
- テスト：`shelf-capture.test.ts`、`test/shelf-capture-smoke.mjs`（コンテナにはミューテックスが無いので失敗の表示を確かめる）

### SHC-05 独立モジュール
- 受け入れ条件：`features/shelf-capture/`。renderer・main・preload からの登録はそれぞれ 1 か所。shared は DOM・Node に依存しない。
- テスト：`shelf-capture.test.ts`

### PEX-01 コマンド
- 受け入れ条件：`maginalia.project.insertExcerpt`（Project の文書の一部を挿入…）が、Project を開いて文書を編集しているときにパレット（一部・抜粋・文書・写す など）にある。
- テスト：`features/project-excerpt/project-excerpt.test.ts`、`test/project-excerpt-smoke.mjs`

### PEX-02 ダイアログ
- 受け入れ条件：今の文書以外の Project の Markdown を一覧から選ぶ。中身を読み取り専用のスクロールできる欄に出し、マウスか Shift＋矢印で連続した範囲を選ぶ。挿入される文の見本を出す。「固定」「部分同期（まだ使えません）」を出す。Ctrl+Enter で挿入、Escape・キャンセルでは何もしない。読み込みは同期ブロックと同じ解決（開いている未保存の文書が優先）。
- テスト：`test/project-excerpt-smoke.mjs`

### PEX-03 挿入
- 受け入れ条件：ダイアログを開く前のカーソル（または選択）の位置に、D-PEX-01 のとおり独立の段落として入れる。開いている間に原稿が変わった・別の文書に切り替わったときは入れない。1 回の元に戻すで戻る。元の文書は変えない。D-PEX-03 の範囲は断る。
- テスト：`project-excerpt.test.ts`、`test/project-excerpt-smoke.mjs`

### PEX-04 独立モジュール
- 受け入れ条件：`features/project-excerpt/`。Electron・Node を読み込まない。renderer からの登録は 1 か所。
- テスト：`project-excerpt.test.ts`

## 既知の制限
- 本を出典にした登録（D-SHC-02）、元の場所の記録（D-SHC-04）、部分同期（D-PEX-02）は設計の承認待ち。
- Shelf への実際の書き込みは Windows の名前付きミューテックスが要るため、Linux のコンテナでは失敗の表示までしか確かめていない（書き手そのものは一時 Shelf で単体テスト）。Windows 実機は NOT VERIFIED。
- #39（エディタ以外の面の選択の取り込み）とはまだつないでいない。
