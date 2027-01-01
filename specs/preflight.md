# 書き出し前のチェック（preflight）

- 機能の略称：PRE（要件 ID の接頭辞）
- 追加バージョン：v0.2.9
- 計画：MAGINALIA_IDE `plan/31`。Issue #123 の「出力前チェック」（2026-12-07 PO 決定：0.2.9 = #123 の残り）。
- 実装ブランチ：`claude/project-thread-yczwtl`（0.2.8 の上に積む）
- 方針（PO 2026-12-07）：UI は最低限で、コマンドパレットから叩ければよい。見た目は機能が出揃ってから刷新する。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-PRE-01 書き出しとの関係 | チェックは書き出しを止めない。コマンド `maginalia.document.preflight` で実行する。書き出しのたびに自動で出すかは未決 | 2026-12-07（エージェント案、要確認） |
| D-PRE-02 重大度 | 書き出しが実際に止まるもの（未解決の引用、本棚につながらない）は「書き出しを止める問題」（error）。それ以外は「確かめてほしい点」（warning） | 2026-12-07（エージェント案、要確認） |
| D-PRE-03 本棚が未設定のとき | 引用を 1 件ずつ出さず、「本棚につながらない」1 件にまとめる（場所を持たない全体の項目） | 2026-12-07（エージェント案、要確認） |
| D-PRE-04 範囲外 | pending 画像・OCR 未照合の資料のチェック（#122・#49 待ち）、表記ゆれ・文字数のチェックは後の版 | 2026-12-07（範囲外） |

## 要件

### PRE-01 未解決の引用を一覧にする
- 受け入れ条件：Preview と同じ解決（resolveReferences）で、解決できなかった QuoteRef を 1 件ずつ、原因（印が壊れている・本棚に無い・書誌が無い／食い違う・引用元の文が変わった など）を日本語で出す。本棚につながらないときは D-PRE-03 のとおり 1 件にまとめる。
- 関連コード：`features/preflight/shared/preflight.ts`（`collectPreflightIssues`、`quoteProblemMessage`）、`features/preflight/renderer/register.ts`（`registerPreflight`）、`renderer/main.ts`（`registerPreflight`）
- テスト：`features/preflight/preflight.test.ts`、`test/preflight-smoke.mjs`（今回は未実行）。NOT VERIFIED：原因ごとの日本語の文言（印が壊れている・本棚に無いなど。実際の原稿と本棚で壊して確かめる）

### PRE-02 注の問題を一覧にする
- 受け入れ条件：中身のない注（`^[]` や空白だけの注）、閉じていない注（`^[` に対応する `]` が無い）、注番号 `[^n]` に対応する本文が無いもの、本文 `[^n]:` がどこからも参照されていないものを出す。`\^[` は注として扱わない。
- 関連コード：`features/preflight/shared/preflight.ts`（`collectPreflightIssues`）
- テスト：`features/preflight/preflight.test.ts`、`test/preflight-smoke.mjs`（今回は未実行）。NOT VERIFIED：空白だけの注が出ること、`\^[` を注として扱わないこと（原稿に書いてチェックする）

### PRE-03 空のリンク・画像
- 受け入れ条件：`[文字]()` と `![説明]()` を「リンク先が空」「画像の場所が空」として出す。
- 関連コード：`features/preflight/shared/preflight.ts`（`collectPreflightIssues`）
- テスト：`features/preflight/preflight.test.ts`

### PRE-04 書き出しに出ない部分は対象外
- 受け入れ条件：退避・メモ（`%%`、SYN-02）の中、コードブロック・コード・HTML コメント（QuoteRef の印は PRE-01 で扱う）の中は報告しない。位置はずらさない（同じ長さで伏せる）。
- 関連コード：`features/preflight/shared/preflight.ts`（`collectPreflightIssues`、`maskNonProse`）
- テスト：`features/preflight/preflight.test.ts`

### PRE-05 一覧から場所へ移る
- 受け入れ条件：ダイアログに件数の要約と、行番号つきの一覧を出す。項目を選ぶ（クリック・Enter）とエディタのその範囲が選ばれ、表示される（`WritingController.revealRange`、原稿は変えない）。問題が無ければ「問題は見つかりませんでした。」。Escape で閉じ、エディタにフォーカスを戻す。
- 関連コード：`features/preflight/renderer/preflight-dialog.ts`（`openPreflightDialog`）、`features/preflight/renderer/register.ts`（`revealRange`）、`features/preflight/shared/preflight.ts`（`summarisePreflight`）
- テスト：`features/preflight/preflight.test.ts`、`test/preflight-smoke.mjs`（今回は未実行）。NOT VERIFIED：行番号つきの一覧の表示、クリックで移ること、Escape で閉じたあとにエディタへフォーカスが戻ること（アプリで操作する）

### PRE-06 独立モジュール
- 受け入れ条件：`features/preflight/` に閉じる。shared は純粋関数で DOM・IPC に依存しない。`renderer/main.ts` からは登録の 1 か所。コマンドはパレットの「書き出し」に出て、日本語の検索語（チェック・確認・出力前・未解決）で見つかる。
- 関連コード：`features/preflight/manifest.ts`（`PREFLIGHT_COMMANDS`）、`features/preflight/renderer/register.ts`（`registerPreflight`）、`renderer/main.ts`（`registerPreflight`）
- テスト：`features/preflight/preflight.test.ts`、`test/preflight-smoke.mjs`（今回は未実行）。NOT VERIFIED：shared が DOM・IPC に依存しないことの自動の検査、チェック以外の検索語（確認・出力前・未解決）で見つかること（パレットで探す）

### PRE-07 長すぎる文中の引用
- 受け入れ条件：解決できた文中の引用（`display: "inline"`）で、読者に見える文が D-QIN-06 の上限を超えるものを「確認」として、字数と上限を添えて出す。
- 関連コード：`features/preflight/shared/preflight.ts`（`collectPreflightIssues`）、`renderer/main.ts`（`displayedQuoteLength`、`INLINE_QUOTE_LIMIT`）
- テスト：`features/preflight/preflight.test.ts`、`test/quote-length-smoke.mjs`（今回は未実行）。NOT VERIFIED：解決できた文中の引用から字数を数えて一覧に出るまで（smoke を実行するか、長い文中の引用でチェックする）

## 既知の制限
- 実機（Windows）は NOT VERIFIED。Linux の Electron スモーク 12/12 PASS。
- 書き出しコマンドからの自動実行は無い（D-PRE-01）。
