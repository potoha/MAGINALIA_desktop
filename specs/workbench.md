# 画面の操作（パレット・画面の形・パネルと配置）

- 機能の略称：WBN
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：ツールバーは NTB、別ウィンドウは NWN、設定の画面とショートカットは SET、テーマは THM。

## 要件

### WBN-01 どの機能もコマンド
- 受け入れ条件：機能には変わらない ID があり、ボタン・メニュー・キー・パレットは同じコマンドを実行する。同じ ID は 2 度登録できない。今使えないコマンドは実行されない。引数が要る内部用のコマンドは、探しても出ない。1 つが失敗しても、ほかは動く。
- 関連コード：`renderer/command-registry.ts`（`CommandRegistry`）、`renderer/exo-host.ts`（`createExoHost`）
- テスト：`renderer/command-registry.test.ts`、`renderer/command-coverage.test.ts`、`renderer/exo-host.test.ts`

### WBN-02 コマンドパレット
- 受け入れ条件：Ctrl+Shift+P で開く。日本語の名前、英語、ひらがな、ローマ字（ヘボン式・訓令式）で見つかる。`>` はコマンド、`project:` は Project、`file:` は文書、`?` は使い方。日本語の変換中のキーには反応しない。
- 関連コード：`renderer/command-palette.ts`（`CommandPalette`、`parseCommandPaletteInput`、`isImeCompositionKey`）、`renderer/kana.ts`（`foldKana`、`romajiToHiragana`）、`renderer/command-readings.ts`（`COMMAND_READINGS`）、`renderer/command-registry.ts`（`CommandRegistry`、`search`）
- テスト：`renderer/command-palette.test.ts`、`renderer/command-romaji.test.ts`、`renderer/command-registry.test.ts`

### WBN-03 名前で開く
- 受け入れ条件：Ctrl+P で開き、文書の名前だけから探して、選んだものを開く。
- 関連コード：`renderer/quick-open-search.ts`（`searchCurrentProjectDocuments`）
- テスト：`renderer/quick-open-search.test.ts`、`renderer/keybinding-service.test.ts`

### WBN-04 機能の一覧とマウスで届くこと
- 受け入れ条件：機能の一覧に、使えるコマンドが 1 回ずつ並ぶ（今使えないものは薄い）。natural と simple はメニューと同じ順、classic は分類も項目も日本語の名前の順（漢字は読みどおりとは限らない）。MOD が足したものは MOD の分類に並ぶ。どの機能にも、マウスだけで 3 回以内に届く。
- 関連コード：`packages/toolkit/src/functions.ts`（`functionGroups`、`placeOf`）、`exo/natural/scripts/build-access-map.mjs`（`buildAccessMap`）、`exo/classic/scripts/build-access-map.mjs`（`buildAccessMap`）、`exo/classic/src/function-index.ts`（`buildFunctionIndex`）
- テスト：`packages/toolkit/src/functions.test.ts`、`exo/classic/src/function-index.test.ts`、`exo/classic/src/access-map.test.ts`、`renderer/exo-natural-access-map.test.ts`

### WBN-05 画面の形を切り替える
- 受け入れ条件：確かめる、すべて保存する、選んだ形を覚える、読み込み直す、の順に進む。どこかで失敗かやめるを選んだら、その先へ進まない。原稿と書き出しの結果は変わらない。覚えたものが読めないときは natural で開く。
- 関連コード：`renderer/exo-selection.ts`（`requestExoSwitch`、`readActiveExo`、`writeActiveExo`）
- テスト：`renderer/exo-selection.test.ts`

### WBN-06 文字とボタンの大きさ
- 受け入れ条件：「ふつう」と「大きめ」を切り替え、次に開いたときも同じ。読めない値は「ふつう」にする。
- 関連コード：`renderer/exo-scale.ts`（`toggleExoScale`、`readExoScale`、`writeExoScale`、`normalizeExoScale`）
- テスト：`renderer/exo-scale.test.ts`

### WBN-07 classic の画面の部品
- 受け入れ条件：左右の帯、左端のアイコンの列を別々に隠せ、「原稿だけ」にして元の並びに戻せる。幅と表示は次に開いたときも同じ。これらのコマンドは classic の画面のときだけ使える。
- 関連コード：`renderer/workbench-core.ts`（`WorkbenchCore`、`restoreLayout`）、`renderer/workbench-commands.ts`（`registerWorkbenchCommands`）
- テスト：`renderer/workbench-core.test.ts`、`renderer/workbench-commands.test.ts`

### WBN-08 natural のパネルの置き場所
- 受け入れ条件：文書はいつも中央に、パネルはいつも左右か下のペインに置く。左右のペインは縦に 3 段まで、下のペインは分けず、高さは文書の 3 分の 1 まで。入らないものはタブにまとめる。置けない所へ落とすと、置けない理由を出す。
- 関連コード：`exo/natural/src/rules.ts`（`canDrop`、`splitTree`、`maxBottomHeight`）、`exo/natural/src/dock.ts`（`createNaturalDock`）
- テスト：`exo/natural/src/rules.test.ts`、`exo/natural/src/layout/layout.test.ts`、`test/exo-natural-dock-smoke.mjs`

### WBN-09 natural のパネルを動かす
- 受け入れ条件：表示する、閉じる、移動先を選ぶ、浮かせる、戻す、ほかの枠とまとめる、フォーカスを移す、をコマンドでもできる。左・右・下のペインはそれぞれ隠せ、片方を隠しても、もう片方の幅と中身は変わらない。
- 関連コード：`exo/natural/src/dock.ts`（`createNaturalDock`、`togglePane`）
- テスト：`test/exo-natural-dock-smoke.mjs`

### WBN-10 natural で原稿を並べる
- 受け入れ条件：同じ原稿を右か下に並べられる。編集できるのはフォーカスのある側だけで、もう一方は読むだけの写し。もとの側を閉じると、残った側で編集を続けられる。
- 関連コード：`exo/natural/src/documents.ts`（`resolveDocumentPanel`）、`exo/natural/src/dock.ts`（`split`、`placeEditor`）
- テスト：`exo/natural/src/documents.test.ts`、`test/exo-natural-dock-smoke.mjs`

### WBN-11 natural の配置
- 受け入れ条件：「執筆」「引用集め」「校正」「原稿だけ」がはじめからあり、名前の変更も削除もできない。自分の配置に名前（80 字まで）を付けて 50 個まで残せる。同じ名前に重ねるときと削除するときは聞く。切り替え・初期に戻す・読み込みは、元に戻せる。書き出したファイルに、パス・文書の名前・個人の情報は入らない。配置でないファイルや新しすぎるファイルは読み込まず、理由を出す。
- 関連コード：`exo/natural/src/layout/controller.ts`（`createLayoutController`）、`exo/natural/src/layout/workspaces.ts`（`parseWorkspaces`、`serializeWorkspaces`、`MAX_WORKSPACES`）、`exo/natural/src/layout/format.ts`（`parseLayout`、`serializeLayout`、`sanitizeDock`）
- テスト：`exo/natural/src/layout/controller.test.ts`、`exo/natural/src/layout/layout.test.ts`、`test/exo-natural-workspaces-smoke.mjs`

### WBN-12 natural の配置を Project ごとに覚える
- 受け入れ条件：配置を変えると 1 秒後に、その Project に残す。開いただけでは書かない。残したものが無い Project は、自分で決めた既定、無ければ「執筆」で開く。壊れたファイルは別の名前で残し、既定で開いて 1 度だけ知らせる。読めなかったファイルには上書きしない。無くなった MOD のパネルは飛ばして知らせる。
- 関連コード：`exo/natural/src/layout/persistence.ts`（`createLayoutPersistence`、`SAVE_DELAY_MS`）
- テスト：`exo/natural/src/layout/persistence.test.ts`、`test/exo-natural-layout-smoke.mjs`

### WBN-13 見出しの行へ移る
- 受け入れ条件：「見出し」パネルの行を押すと、原稿のその見出しへカーソルが移り、見える所に出る。原稿は変わらない。
- 関連コード：`renderer/exo-ui-state.ts`（`headingsOf`、`createExoUiState`）、`renderer/controller.ts`（`revealRange`）、`renderer/main.ts`
- テスト：NOT VERIFIED（見出しの一覧が出ることは `test/exo-natural-dock-smoke.mjs` で確かめるが、押して移る所の自動テストは無い）

## 要確認
- WBN-09 のコマンドは、どれも画面の通しの確認だけで、単体テストが無い。
