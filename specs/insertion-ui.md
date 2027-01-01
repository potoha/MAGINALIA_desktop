# 挿入 UI：書式と挿入のツールバー、右クリック、パレット（機能優先の版）

- 機能の略称：IUI（要件 ID の接頭辞。INS はインストーラーが使っている）
- 追加バージョン：v0.2.8
- 計画：MAGINALIA_IDE `plan/31` の 0.2.8（2026-12-07 PO 新設）。Issue #160。
- 実装ブランチ：`claude/project-thread-yczwtl`（0.2.7 の上に積む）
- 方針（PO 2026-12-07）：UI/UX は機能が出揃ってから最後に刷新する。今は全機能があり、コマンドパレットから叩ければ見た目は問わない。Figma 設計は待たない。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-IUI-01 設計の順番 | Figma 設計を待たずに、コマンドを先に揃える。見た目の刷新は機能が出揃った後 | 2026-12-07（PO 方針） |
| D-IUI-02 ツールバーの形 | Office 型のリボンにはせず、グループ分けした 1 段の小さなバー（plan/23 Phase C「リボンにしない」）。グループ：履歴・段落・書式・執筆の記法・引用・挿入・表示・その他（使えないコマンドしか無いグループは隠れる） | 2026-12-07（エージェント案、要確認） |
| D-IUI-03 パレットの言葉 | 英語の題のコマンドにも日本語の検索語（太字・見出し・テーブル・ふりがな など）を足す。コマンドの題そのものの日本語化は最後の UI 刷新でまとめて行う | 2026-12-07（エージェント案、要確認） |
| D-IUI-04 ルビの入れ方 | ダイアログで親文字と読みを入れて `(親)[るび]` を書く。IME で `[` が「 になる問題を避けられる。読みに `|` か `｜` を入れると一字ずつのルビ | 2026-12-07（エージェント案、要確認） |
| D-IUI-06 引用者注記の文言（0.2.9） | 〔 〕（補記）、（ママ）、（傍点引用者）の固定の文言。書式テンプレートによる切り替え（例：〔ママ〕・［ママ］）は後（#123 未決）。QuoteRef の一部引用の中に注記を持たせる（引用文の改変）は QuoteRef の契約の変更なので扱わない（D-QIN-05、ADR が要る） | 2026-12-07（エージェント案、要確認） |
| D-IUI-05 範囲外 | ツールバーの折りたたみ、Monaco での見た目（Monaco は #72 で撤去） | 2026-12-07（範囲外） |

## 要件

### IUI-01 執筆の記法の挿入コマンド
- 受け入れ条件：`maginalia.authoring.insertRuby`（ルビを付ける…）、`insertNote`（注）、`insertHeadNote`（頭注 `^["…]`）、`insertFootNote`（脚注 `^[_…]`）がある。選択があればそれを包み、無ければ空の記法を入れてカーソルを中に置く。空行をまたぐ選択には入れない。1 回の元に戻すで戻る。ルビはダイアログの間に原稿が変わったら書き込まない。
- 関連コード：`features/insertion-ui/shared/insertion.ts`（`planRuby`、`validateRuby`、`planNote`）、`features/insertion-ui/renderer/register.ts`（`registerInsertionUi`）、`features/insertion-ui/renderer/ruby-dialog.ts`（`openRubyDialog`）
- テスト：`features/insertion-ui/insertion-ui.test.ts`、`test/insertion-ui-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：ダイアログの間に原稿が変わったら書き込まないこと、1 回の元に戻すで戻ること（アプリで操作する）

### IUI-02 書式と挿入のツールバー
- 受け入れ条件：`role="toolbar"`、名前は「書式と挿入」。グループごとに `role="group"` と日本語の名前。Tab で入るのは 1 か所で、矢印・Home・End で移る。ボタンはすべて既存のコマンド ID を実行する（独自の処理を持たない）。
- 関連コード：`renderer/utility-bar.ts`（`UtilityBar`）、`features/insertion-ui/manifest.ts`（`TOOLBAR_ENTRIES`、`TOOLBAR_GROUP_LABELS`）、`features/insertion-ui/renderer/register.ts`（`registerInsertionUi`）
- テスト：`features/insertion-ui/insertion-ui.test.ts`、`test/insertion-ui-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：Tab で入るのが 1 か所であること、矢印・Home・End の移動（キーボードで操作する）

### IUI-03 右クリックのメニュー
- 受け入れ条件：選択中は記法（ルビ・注・頭注・脚注）を出し、カーソルだけのときは挿入系を出す。メニューは窓からはみ出さない（高さを超えたらスクロールし、位置を窓の内側に寄せる）。
- 関連コード：`features/insertion-ui/manifest.ts`（`INSERTION_MENU`）、`renderer/context-menu-surface.ts`（`ContextMenuSurface`）
- テスト：`test/insertion-ui-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：メニューが窓からはみ出さないこと、カーソルだけのときに挿入系が出ること（小さい窓で右クリックする）

### IUI-04 パレットから全部叩ける
- 受け入れ条件：記法・引用（0.2.7 の 3 コマンド）・書式・挿入のコマンドがすべてパレットに出て、日本語の検索語で見つかる（例：テーブル → 表の挿入、ふりがな → ルビ）。
- 関連コード：`features/insertion-ui/manifest.ts`（`CORE_COMMAND_KEYWORDS`、`INSERTION_COMMANDS`）、`renderer/command-registry.ts`（`addKeywords`）、`features/insertion-ui/renderer/register.ts`（`registerInsertionUi`）
- テスト：`test/insertion-ui-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：全コマンドがパレットに出て日本語の検索語で見つかること（自動テストは無い。パレットで検索する）

### IUI-05 独立モジュール
- 受け入れ条件：`features/insertion-ui/` に閉じ、main.ts からは `registerInsertionUi` の 1 か所で登録する。コアのツールバー登録はこのモジュールに移した。
- 関連コード：`features/insertion-ui/renderer/register.ts`（`registerInsertionUi`）、`renderer/main.ts`（`registerInsertionUi`）
- テスト：`features/insertion-ui/insertion-ui.test.ts`、`test/insertion-ui-smoke.mjs`（2027-01-01 PASS）

### IUI-06 引用者注記のコマンド（0.2.9）
- 受け入れ条件：`maginalia.authoring.insertSupplement`（〔 〕で補う）は選んだ文を〔 〕で囲み、選択が無ければ〔〕を入れて中にカーソルを置く。改行をまたぐ選択には入れない。`insertSic`（（ママ）を付ける）と `insertEmphasisNote`（（傍点引用者）を付ける）は選んだ文かカーソルの直後に付ける。すでに同じ印が直後にあれば二重に付けない。空行をまたぐ選択には入れない。パレットと、選択中の右クリック（記法とは別のグループ）に出る。
- 関連コード：`features/insertion-ui/shared/insertion.ts`（`planSupplement`、`planEditorialMark`）、`features/insertion-ui/renderer/register.ts`（`registerInsertionUi`）、`features/insertion-ui/manifest.ts`（`INSERTION_MENU`）
- テスト：`features/insertion-ui/insertion-ui.test.ts`、`test/preflight-smoke.mjs`（2027-01-01 PASS）

### IUI-07 見出しは押すたびに下がる（PO 2026-12-25）
- 受け入れ条件：`maginalia.editor.cycleHeading` は、本文 → 見出し 1 → 2 … 6 → 本文 と替える。カーソルは同じ字の所に残り、1 回の元に戻すで 1 段戻る。ツールバーと右クリックの「見出し」がこれを呼ぶ。決まったレベルにするコマンド（`setHeading1`〜`6`）は残す。
- 関連コード：`renderer/markdown-commands.ts`（`cycleHeading`）、`renderer/core-commands.ts`（`cycleHeading`）、`features/insertion-ui/manifest.ts`（`TOOLBAR_ENTRIES`）、`renderer/main.ts`
- テスト：`renderer/cycle-heading.test.ts`、`test/manuscript-count-smoke.mjs`（2027-01-01 PASS）。NOT VERIFIED：1 回の元に戻すで 1 段戻ること、右クリックの「見出し」がこれを呼ぶこと（アプリで操作する）

### IUI-08 浮いたリボンの順番と名前（廃止）
- 2026-12-25 に、浮いたリボンそのものを無くした。順番と名前は `specs/natural-toolbar.md`（NTB-01）。「字下げ」「コメント」の名前は classic のツールバーにも残る。

## 要確認
- 右クリックのメニューで、コアのコマンドは英語の題のまま（D-IUI-03 の通り最後の刷新で日本語化）。
- 実機（Windows・日本語 IME）は未確認。Linux の Electron スモーク 14/14 PASS。
