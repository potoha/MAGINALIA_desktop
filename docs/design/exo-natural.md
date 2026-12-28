# exo natural 設計書（dockview ＋ Spectrum Web Components）

- 状態: 設計（2026-12-18）。実装は段階ごとの prompt（`N1`〜`N6`）で、PO がローカルの Claude Code で行う。
- 依頼（PO 2026-12-18）: 本番の exo「natural」を開発の片手間に始める。まず Figma でモックを作り、それをインポートする形で実装する。exo と core は完全に独立。exo は CSS で書いたテーマで色合いなどを変えられる。exo を変えても組版の書式は変わらない（ライブプレビューの表示を変えるのは可）。ネイティブウィンドウ対応も exo 側の機能として並行して作る。natural は Photoshop のように機能をウィンドウとして自由に組み合わせ、浮かせ（フローティング）、まとめ（コンバイン）られる。既存の UI 系 issue は natural に統合する。
- 決定（PO 2026-12-18）: 標準 exo の名前は natural。文書（md）は中央ペインから出さず、エディタは別ウィンドウにしない。PR の向き先は `dev-natural`。
- 決定（PO 2026-12-18）: ドッキングは **dockview**、部品は **Adobe Spectrum Web Components** を使う。
- 前提の設計: `docs/design/ui-exo-layers.md`（exo の層・exo protocol・rescue・マニフェスト）。この設計書はその §9 の 7 段目「`exo/standard`（Photoshop 形式）」を natural として具体化する。標準 exo の名前は **natural**（D-EXO-05 の決着、PO 2026-12-18 決定）。
- Figma: ファイル「MAGINALIA UI 刷新」（fileKey `FDqgfmsB0IZ4J8YWzV5N1Y`）のページ「natural 部品」「N0 基本の画面要素（PO 定義 2026-12-18）」（正）「N0 旧案（PO 定義の前）」「N1 浮かせる・まとめる」「N2 ネイティブウィンドウ」「N3 テーマ切替（CSS 変数）」。変数コレクション `natural/core`（4 テーマのモード）・`natural/exo`・`natural/size`。

---

## 0. ひとことで（非エンジニア向け）

natural は、MAGINALIA の新しい「顔」です。ファイル一覧、本棚、注と引用、執筆の記録などの道具を、それぞれ 1 枚の「パネル」として扱います。パネルは

- 左右・下のドックに並べる、
- 同じ枠にまとめてタブにする（コンバイン）、
- 画面の上に浮かせる（フローティング）、
- 別のウィンドウにして 2 枚目の画面へ持っていく（ネイティブウィンドウ）、

ことができます。並べ方は「配置」として名前を付けて保存でき、「執筆」「引用集め」「校正」などをすぐ切り替えられます。どんなに崩しても「配置を初期に戻す」がいつも見える所にあります。原稿（md）は真ん中の「中央ペイン」にだけ開き、左右・上下に並べられます。中央ペインの上には、今している作業に合わせた操作が並ぶ「コンテキストメニューバー」が浮いて出ます。文字を書いているときは、書式と挿入のアイコンが並びます。どのパネルを出すかは「表示」メニューで選びます。

ドラッグが苦手でも、各パネルの「操作」メニューから同じことが全部できます。キーボードではコマンドパレット（ローマ字でも可）から全部できます。

色はテーマ（CSS の変数）で変わります。テーマや画面の形を変えても、原稿の中身と、PDF・Word の仕上がりは変わりません。

---

## 1. 方針と守ること

| # | 方針 | どう守るか |
|---|---|---|
| P1 | exo と core は完全に独立 | natural は `packages/exo-protocol` と `packages/toolkit`（できるまでは exo-protocol だけ）以外を import しない。境界テスト（`exo/natural/src/boundary.test.ts`、`exo/classic` と同じ方式）。core は natural を知らない（読み込むのは exo ローダーだけ）。 |
| P2 | 組版の書式は exo で変わらない | 書き出し（`export-renderer`・`export-preview`・PDF/DOCX）は exo の CSS を読まない。exo の CSS 変数（`--exo-*`・`--dv-*`・`--spectrum-*`）を書き出しの経路で参照しないことをテストで確かめる（§4.6）。 |
| P3 | ライブプレビューの見え方は exo で変えてよい | エディタ（CM6）が見る変数は `--preview-*` に限る。既定値は core（theme 機能）が持ち、exo は上書きだけできる。 |
| P4 | テーマは CSS 変数 | 色の正本は今の theme 機能の 17 の基本色（`--color-*`）と、そこから作る役割色。natural はそれを `--exo-*` に読み替え、さらに dockview（`--dv-*`）と Spectrum（`--spectrum-*`・`--mod-*`）へ橋渡しする。natural 独自の色の正本は持たない。 |
| P5 | マウスだけで全機能 | パネルの移動・浮かせる・まとめる・別ウィンドウ・閉じる・戻すは、すべて「操作」メニューにもある。ドラッグは近道にすぎない。 |
| P6 | キーボードはパレットで全機能 | natural の操作はすべてコマンド（`natural.*`）として登録し、`command-readings.ts` にローマ字の読みを足す。 |
| P7b | 要らない機能は足さない | 技術的にできても、使って嬉しくない機能は作らない（PO 2026-12-18、下ペインの分割を見送った例） |
| P7 | 怖くない | 画面の言葉は日本語。アイコンだけのボタンは、原稿のツールバー・「ファイル」パネルの上の列・表示の切り替え・取り消しとやり直し・タブの ×「閉じる」だけ（PO 2026-12-23・25）。必ず日本語の名前をツールチップと読み上げ名に付ける。ほかのボタンには文字を添える。崩した配置は「配置を初期に戻す」でいつでも戻る（状態バー右端と「配置」メニューに常に出す）。閉じたパネルは「ウィンドウ」メニューにいつも並ぶ。 |
| P8 | 軽さ（目標: 作業中 500MB 以内） | 別ウィンドウは同じレンダラーの中に開く（§5、実測 +約 9MB）。Spectrum は使う部品だけ読み込む。 |
| P9 | classic を壊さない | natural は選んだときだけ動く。既定は当面 classic。切り替えはコマンドと設定から。natural が起動できなければ rescue に落ちる。 |

---

## 1.5 画面の要素（PO 定義 2026-12-18）

基本の思想は **Photoshop と VS Code のいいとこ取り**。画面は次の要素でできている。

| 要素 | 中身 | 決まり |
|---|---|---|
| ヘッダー | ロゴ、メニューバー（ファイル・編集・挿入・表示・ヘルプ）、現在地、入力バー（コマンドパレットを開く）、書き出す、設定、OS のウィンドウ操作 | メニューバーの項目はコマンドの分類から自動で作る（手書きの一覧を持たない）。メニュー名は MAGINALIA の言葉に合わせて N3 で確定。**配置のクイック切り替えはヘッダーに置かない**（PO 2026-12-18。配置の切り替えは設定と「表示」メニューから） |
| 取り消し・やり直し（ヘッダーの現在地の左） | 取り消し（↶）とやり直し（↷）のアイコンボタン 2 つ | 押すと `maginalia.editor.undo`／`maginalia.editor.redo`（Ctrl+Z／Ctrl+Y・Ctrl+Shift+Z と同じ）。取り消せない・やり直せないときは薄くして押せない。アイコンだけの部品の例外として、ツリーと同じくツールチップと読み上げ名（「取り消し（Ctrl+Z）」「やり直し（Ctrl+Y）」）を付ける。対象はフォーカスしている文書の枠。**履歴ツリーのパネルは置かない**（PO 2026-12-18。§10.1） |
| フッター | 保存の状態、文字数・原稿用紙・ページ数・プロジェクトの合計（core が数える。ページ数を押すと数える、ほかは内訳）、本棚、確認が要る件数、右端に「配置を初期に戻す」 | 各項目は押すとコマンドを呼ぶ。「配置を初期に戻す」は残す（PO 2026-12-18） |
| 左ペイン・右ペイン・下ペイン | 設定パネル群（ファイル、見出し、本棚、注と引用、文書の情報、執筆の記録、検索結果、引用の一覧、書き出し前のチェック、各種設定パネル、MOD の view） | 設定パネルは浮かせられ、どのペインにも自由に吸い付く（ドック）。**左右ペインは縦に最大 3 段**に分けられる。**下ペインは中央ペインの下だけ**（VS Code のターミナルと同じ。左右ペインの間）に置き、**高さは中央ペインの 1/3 まで**。各ペインとその各段にタブがあり、複数のパネルをまとめられる。**下ペインは分割しない**（1 枚で、タブだけ。PO 2026-12-18: 必要のない機能は足さない）。別ウィンドウにもできる |
| 中央ペイン（＝中央ウィンドウ） | md ファイルの文書だけ。タブで複数開ける。2 つの文書を左右または上下に並べられる（分割） | **パネル（コマンドの窓）は中央ペインに置けない**。文書は中央ペインから出さない（浮かせ・別ウィンドウにしない。並べたいときは分割） |
| 表示の切り替え（中央ペインのタブの右） | アイコン 3 つのラジオボタン: ソースコードモード（`</>`）、エディタ（ペン）、組版ビュー（ページ） | **これだけを置く**（PO 2026-12-18。「横｜縦」の切り替えは置かない。縦横は書き出し設定の `writingMode` が正本）。命令との対応: ソースコード＝`maginalia.renderer.showSource`、エディタ＝`maginalia.renderer.showEdit`、組版ビュー＝書き出しエンジンのプレビュー（export-preview の prompt で入る `maginalia.renderer.showExportPreview`。入るまでは今の `maginalia.renderer.showPreview`／`showPrintView`）。分割時は枠ごとに持つ。アイコンだけの部品の例外として、ツールチップと読み上げ用の名前（「ソースコード」「エディタ」「組版ビュー」）を必ず付け、パレットからも同じ名前で呼べるようにする |
| 専用作業ウィンドウ | それ自体が作業の場になる画面。レビュワー（取り込み・確認）、書き出し（設定と仕上がりのプレビュー）、設定、MOD 管理 | **OS の別ウィンドウとして開く**（§5 の仕組み）。中央ペインには置かない。ペインに吸い付かない（ドックに戻す操作は無い）。浮かせる（本体の中に浮く窓）にもしない。種類ごとに 1 枚だけで、もう一度開くと前に出る。中の並び方はウィンドウごとに決めた固定の形。閉じると終わり（原稿は本体のまま）。位置と大きさはアプリ全体で覚える |
| コンテキストメニューバー | 今している作業の操作。中央ペインの上部に浮いて出る。文字を書くときは、書式と挿入のアイコン（原稿のツールバー） | **動かせない**（ドラッグもドックもしない）。本文には重ならない。分割しているときは、編集している側の上に出る。引用・画像の上ではその操作、ペインのパネルを使っているときはそのパネルの主な操作に変わる。幅に入らないものは「ほか ▾」。読むだけの表示では出ない。並びと受け入れ条件は `specs/natural-toolbar.md` |
| コンテキストメニュー | 右クリックで開くメニュー | 中身は今の context-menu の登録（`editor.selection`・`editor.caret`・`editor.quote-ref` など）。中央ペインの文書では「右に並べて開く」「下に並べて開く」も出す |
| コマンドパレット | 全機能の入口（ローマ字でも引ける） | ヘッダーの入力バーと Ctrl+K・Ctrl+Shift+P で開く |
| 表示メニュー | 各種パネル（設定パネル類を含む）の表示・非表示 | 全パネルがチェック付きで並ぶ。左・右・下ペインそのものの表示・非表示、配置の切り替えと「配置を初期に戻す」もここ。閉じたパネルはここからいつでも戻せる |

dockview での作り方:

- 中央ペインは「文書の枠」だけを入れる dockview のグループ群。左右・上下の分割は dockview の分割をそのまま使う。
- 左・右・下ペインは dockview の端のグループ（edge group）か、グリッドの固定位置のグループ。どちらが合うかは N3 で試して決める。
- 段数と大きさの制限は natural が守る: 左右ペインで 4 段目を作るドロップ（段の上下の端へ落とす）と、下ペインを分けるドロップ（下ペインの左右の端へ落とす）は `onWillShowOverlay` で止め、「ここには並べられません（左右のペインは 3 段まで／下のペインは分けられません）。タブとしてまとめてください」と出す。下ペインの高さは仕切りを動かしても中央ペインの 1/3 を超えない（dockview の大きさの制約 `setConstraints` などで）。
- **中央ペインとペインの間のドロップを禁止する**: dockview の `onWillShowOverlay`（落とす先の表示の前に呼ばれ、`preventDefault()` で止められる）で、パネルを文書の枠へ・文書をペインへ落とせないようにする。浮かせる対象もパネルだけ。
- コンテキストメニューバーは dockview の外（natural の重ね表示の層）に置き、編集している文書の枠の位置に合わせて出す。

---

## 2. 部品の選定と調査結果

### 2.1 dockview（ドッキング）

- `dockview-core` 8.11.1（2026-12-03 公開、MIT、React なしの核）。2026 年 10〜12 月に 7 回リリースがあり、活発。React 版 `dockview` もあるが natural は核（`dockview-core`）を使う。
- できること: グリッドのドック、タブでまとめる、浮かせる（`addFloatingGroup`）、別ウィンドウ（`addPopoutGroup`）、配置の保存と復元（`toJSON()`／`fromJSON()`）、ドラッグ中の 5 方向ガイド（コンパス）、見た目は CSS 変数（`--dv-*`）。
- 試作（Electron 44.3.0、このリポジトリと同じ版。試作一式は `/mnt/project-files/exo-natural/proto/`）:

| 確かめたこと | 結果 |
|---|---|
| 浮かせる（`addFloatingGroup`） | 動く。`toJSON().floatingGroups` に位置と大きさが入る |
| 別ウィンドウ（`addPopoutGroup`）、ページを `loadFile`（file://）で開いた場合 | **開かない**。dockview 8.11 は `file:` の URL を安全上の理由で拒む（`onDidOpenPopoutWindowFail` の理由 `url-refused`）。MAGINALIA の本体は `loadFile` なので、このままでは使えない |
| 同上、専用スキーム（`maginalia-app://`、`protocol.handle`）で開いた場合 | 動く。子ウィンドウは**同じレンダラー処理**（同じ OS プロセス）で開き、パネルの DOM が子ウィンドウへ運ばれる。入力欄への入力も元の文書から読める。閉じると元のグリッドへ戻る。`toJSON().popoutGroups` に位置が入る |
| 別ウィンドウへ運んだパネルの中の **Spectrum の部品** | **見た目が壊れる**。Spectrum（Lit 製）は部品ごとの CSS を「構築済みスタイルシート」で持っていて、Chromium はそれを別の文書へ持ち込めない（`NotAllowedError: Sharing constructed stylesheets in multiple documents is not allowed`）。ボタンの色・大きさ・書体が消える。Lit の旧方式（`<style>` 要素）に落としても `sp-theme` 側が同じ理由で失敗し、大きさの変数が消える |
| 自前の子ウィンドウ（`window.open` で同じ出所のページを開き、**子の中でパネルを描き直す**） | 動く。file:// のままでも、専用スキームでも動く。同じレンダラー処理で開き（メモリ増は約 +9MB）、Spectrum の見た目も正しい（ボタン 32px・朱色）。子から `window.opener` を通して本体の窓口を同期で呼べる |

結論: **ドック・タブ・浮かせるは dockview に任せ、別ウィンドウは dockview の popout を使わず natural が自分で開く**（§5）。本体を専用スキームへ移す必要もない（file:// のまま。localStorage の出所が変わって設定が消える危険を避けられる）。

- 2 つ目の BrowserWindow を別プロセスで開くと +約 112MB（試作の実測）。別ウィンドウを増やすたびにこれが増えるのは目標（500MB）に合わないので採らない。

### 2.2 Adobe Spectrum Web Components（部品）

- `@spectrum-web-components/*` 1.12.6（2026-11-09、部品は Apache-2.0。`theme` パッケージだけ表記が ISC）。Lit 製の Web Components なので、React にしなくても、将来 core を React にしても使える。
- 次世代版 `@adobe/spectrum-wc` 2.0.0-beta.8（2026-12-08）はまだベータ。**1.12 系の `system="spectrum-two"`（Spectrum 2 の見た目）を使う**。試作で `sp-theme system="spectrum-two"` が Electron 44 で正しく描けることを確認（ボタンは角丸 16px の Spectrum 2 の形）。
- 大きさ: 使う 8 部品（theme・button・action-menu・menu-item・tabs・tab・textfield、Spectrum 2 の明・暗と中・大の大きさ）で、圧縮前 785KB・gzip 137KB。全テーマ同梱だと 960KB。**使う部品とテーマだけを import する**。
- 着せ替えの方法（3 段）:
  1. `sp-theme` の属性: `system="spectrum-two"`、`color="light|dark"`（テーマの `scheme` から決める）、`scale="medium|large"`（「文字とボタンの大きさ: ふつう／大きめ」）、`lang="ja"`。
  2. 全体の変数 `--spectrum-*`（例: アクセント色、書体）を `sp-theme` に設定すると影の中（shadow DOM）まで継承される。
  3. 部品ごとの変数 `--mod-<部品>-*`（例: `--mod-button-background-color-default`）。試作でボタンの色を朱（`#9b4b36`）に変えられることを確認。
- 日本語: Spectrum の既定の書体は Adobe Clean（Adobe Clean Han）で、**同梱されておらず、使う権利もない**。必ず `--spectrum-sans-font-family-stack` と `--spectrum-cjk-font-family-stack` を `"Noto Sans JP", system-ui, sans-serif` に差し替える（試作で日本語が Noto Sans JP で出ることを確認）。`lang="ja"` を `sp-theme` に付けると CJK 用の行の高さが使われる。
- Electron 上の注意:
  - Spectrum の重なり（メニュー・ツールチップ）は `popover` を使う。浮かせたパネル（同じ文書の中）では問題ない。別ウィンドウでは子ウィンドウの中で部品を作るので、その子の文書の中に開く（§5）。
  - 構築済みスタイルシートの制限のため、**Spectrum の部品を作った文書から別の文書へ DOM を運ばない**。これを守るため、natural のパネルは「作り直せる」形（§3.3 のパネル定義）にする。
  - アイコン `@spectrum-web-components/icons-workflow` は Apache-2.0。アイコンだけのボタンは P7 の所だけ。Spectrum 2 に無い絵（ただの丸になる）は `exo/natural/src/glyphs.ts` に自分で描く。
- dockview と並べるときの注意:
  - 見た目の食い違い: dockview のタブ・枠・ガイドは dockview が描き、ボタンやメニューは Spectrum が描く。両方を同じ `--exo-*` から色を取る橋渡し CSS（§4.3・§4.4）を置き、dockview のタブは `createTabComponent` で natural のタブ（Spectrum の文字・大きさに合わせたもの）に差し替える。
  - ダークテーマ: dockview は既定がダーク寄りの色（試作の画面）なので、橋渡し CSS で必ず全部上書きする。`sp-theme color` はテーマの `scheme` と連動させる。
  - 角の丸み: Spectrum 2 のボタンは丸 16px、入力欄 8px。dockview の枠は 6px（`--dv-border-radius`）。混ざっても違和感がないよう、パネルの枠は 6px、操作部品は Spectrum に任せる、と決める。
  - 怖くない見た目: Spectrum 2 は余白が広く、押せる大きさが 32px 以上あり、UI ポリシーに合う。「大きめ」は `scale="large"`（40px 前後）にする。英語の既定ラベル（Spectrum の「Close」など）は必ず日本語の `label` を渡す。

### 2.3 比べた候補（参考）

| 候補 | 版・更新 | 浮かせる | 別ウィンドウ | React なしで使えるか | 判断 |
|---|---|---|---|---|---|
| **dockview-core** | 8.11.1（2026-12） | あり | あり（ただし §2.1 の制限） | 使える | **採用**（PO 決定） |
| react-dockable | 0.0.1（2022-05 から更新なし） | — | — | React 必須 | 不採用（止まっている） |
| flexlayout-react | 0.11.2（2026-11） | 限定的 | あり | React 必須 | 不採用 |
| rc-dock | 5.2.0（2026-12） | あり | なし | React 必須 | 不採用 |
| golden-layout | 2.6.0（2023-02 から更新なし） | あり | あり | 使える | 不採用（止まっている） |

将来 core を React にしても、natural は dockview-core を DOM で使うのでそのまま動く。React にした場合は `dockview`（React 版）に移る道もある。

---

## 3. exo と core の境界

### 3.1 natural が触れてよいもの

`docs/design/ui-exo-layers.md` §4 の exo protocol の 5 つの窓口だけ:

| 窓口 | natural での使い道 |
|---|---|
| `commands`（list / search / execute / onDidChange / keybindingFor） | 上の帯の入力バー、メニュー、パネルの「操作」、ボタン。natural は機能を自分で実装しない |
| `state`（文脈キー、開いている文書のタブ、ファイルの木、本棚の検索結果、状態表示、通知、進み具合） | パネルの中身・状態バー・文書タブ |
| `slots`（panel / toolbar / context-menu / status / center / dialog） | panel＝左・右・下ペインのパネル、center＝中央ペイン（md の文書だけ）。足すもの: `context-bar`（コンテキストメニューバーの中身。natural は、書ける場面かどうかを見るのに使い、文字を書くときの並びは自分で持つ） |
| `toolkit`（mountEditor / mountPreview / mountServiceView / openPalette / showDialog） | 中央の原稿、プレビュー、Reviewer、パレット |
| `storage` と `theme` | 配置の保存（§6）、テーマ変数の受け取り |

natural に足りない窓口が見つかったら、natural 側で回避せず、exo protocol を「足すだけ」の変更（小番号を上げる）で増やす。

### 3.2 natural が持つもの・持たないもの

| natural が持つ | natural が持たない（core） |
|---|---|
| パネルの並べ方・浮かせ方・別ウィンドウ・配置の保存 | 文書の開閉・保存・自動保存 |
| 上の帯・状態バー・メニューの見せ方 | コマンドの実体、ショートカットの割り当て（`keybinding-service`） |
| `--exo-*` 変数と、dockview・Spectrum への橋渡し CSS | 色の正本（theme 機能、`--color-*`） |
| パネルの「中身の描き方」（Spectrum で描く） | パネルに出すデータ（state から読むだけ） |
| ライブプレビューの見え方の上書き（`--preview-*`） | 書き出しの組版（PDF・DOCX・書き出しプレビュー） |
| 別ウィンドウの開け閉め（exo 側の機能） | BrowserWindow を作る許可（main の `setWindowOpenHandler` で、決まった URL だけ許す） |

### 3.3 パネル定義（natural の内部）

dockview に渡すパネルは、次の形で登録する。中身を「作り直せる」ことが別ウィンドウの前提（§5）。

```ts
interface NaturalPanelDefinition {
  id: string;                 // view id。core の view・MOD の view と同じ文字列（例 "core.shelf"、"mod.<modId>.<viewId>"）
  title: string;              // 日本語の題
  defaultArea: "left" | "right" | "bottom";   // 中央ペインには置けない（文書だけ）
  canFloat: boolean;          // 既定 true
  canWindow: boolean;         // 別ウィンドウにできるか（既定 true）
  contextActions?: string[];  // パネルの「操作 ▾」の先頭に出す command id
  create(host: PanelHost): PanelInstance; // host.document の中で DOM を作る。別ウィンドウでは子ウィンドウの document が来る
}
interface PanelHost { document: Document; exo: ExoProtocol; }
interface PanelInstance { element: HTMLElement; dispose(): void; }
```

- 機能 MOD の view（PR #168 の `view`）は、natural が自動でこの形に包む（MOD は natural を知らない）。
- パネルは自分の状態（検索語・スクロール位置など）を DOM に持たず、`exo.storage` か state から作り直せるようにする。

---

## 4. テーマ（CSS 変数）

### 4.1 層

```
theme 機能（core）  --color-*（17 の基本色 ＋ 役割色）、--space-*、--radius-*、--font-*、--line-*、--size-*
        ↓ natural が読み替え（exo/natural/src/styles/tokens.css）
natural             --exo-*（下の表）
        ↓ 橋渡し（exo/natural/src/styles/bridge-dockview.css・bridge-spectrum.css）
dockview            --dv-*
Spectrum            sp-theme の属性、--spectrum-*、--mod-*
```

ユーザーのテーマ（`ThemeDefinition.css`、今の theme 機能のまま）は最後に当たるので、`--exo-*` も上書きできる。

### 4.2 基本色（正本は core。Figma の `natural/core` と同じ値）

| 変数 | 紙（既定） | 古書 | 夜 | 墨（高コントラスト） |
|---|---|---|---|---|
| `--color-canvas` | #f4f1eb | #e9dcc3 | #15181c | #ffffff |
| `--color-surface` | #fffdf8 | #f6ecd8 | #1d2126 | #ffffff |
| `--color-surface-input` | #ffffff | #fbf5e9 | #252a30 | #ffffff |
| `--color-surface-subtle` | #f4f1eb | #ede1c9 | #191c21 | #f0f0f0 |
| `--color-ink-primary` | #24313d | #3b2f22 | #e7e2d9 | #000000 |
| `--color-ink-secondary` | #4e5b65 | #5c4b38 | #b6aea2 | #262626 |
| `--color-border-default` | #d5cec3 | #d2bf9b | #3a4048 | #8c8c8c |
| `--color-border-strong` | #75675a | #7a6346 | #8e8579 | #000000 |
| `--color-selection` | #dceaf7 | #e6d3a6 | #2b4560 | #b8d6ff |
| `--color-focus` | #273f59 | #4f3418 | #9cc4ee | #0033cc |
| `--color-highlight` | #ffe59a | #f2d47a | #6e5c1c | #ffe14d |
| `--color-accent` | #9b4b36 | #8a3a1e | #e4997f | #7a2810 |
| `--color-danger` | #8d2929 | #8d2929 | #f19494 | #a00000 |
| `--color-warning` | #fff8ec | #f7ebcb | #2c2717 | #fff3cf |
| `--color-success` | #2f6d4a | #3b6b38 | #86d0a0 | #0f5a2a |
| `--color-on-emphasis` | #ffffff | #ffffff | #15181c | #ffffff |
| `--color-shadow` | #24313d | #3b2f22 | #000000 | #000000 |

役割色（`--color-ink-muted` など約 140）は `apps/desktop/src/renderer/tokens.generated.css` のとおり。natural はできるだけ基本色だけを使う。

### 4.3 natural の変数（`--exo-*`、Figma の `natural/exo`・`natural/size`）

| 変数 | 既定（読み替え元） | 使う所 |
|---|---|---|
| `--exo-frame-bg` | `--color-canvas` | ウィンドウ全体・原稿の周りの机 |
| `--exo-dock-bg` | `--color-surface-subtle` | 上の帯・ドック・状態バー |
| `--exo-panel-bg` | `--color-surface` | パネルの中 |
| `--exo-panel-header-bg` | `--color-surface-subtle` | パネルの見出し（タブの帯） |
| `--exo-panel-tab-active-bg` | `--color-surface` | 選んでいるタブ |
| `--exo-panel-border` | `--color-border-default` | パネルの枠・区切り |
| `--exo-paper-bg` | `--color-surface` | 原稿の紙 |
| `--exo-drop-target` | `--color-focus` | ドラッグの落とす先の枠・ガイド |
| `--exo-drop-target-soft` | `--color-selection` | 落とす先の塗り |
| `--exo-grip` | `--color-border-strong` | つまみ（⠿） |
| `--exo-chrome-text` | `--color-ink-primary` | 上の帯・パネルの文字 |
| `--exo-chrome-text-muted` | `--color-ink-secondary` | 補足の文字 |
| `--exo-accent` | `--color-accent` | 選んでいるタブの下線、主なボタン |
| `--exo-topbar-height` | 44px | 上の帯（OS のタイトルバーを兼ねる） |
| `--exo-panel-header-height` | 32px | パネルの見出し |
| `--exo-tab-height` | 34px | 文書のタブ |
| `--exo-statusbar-height` | 26px | 状態バー |
| `--exo-target-min` | 32px | 押せる大きさの下限（「大きめ」で 40px） |
| `--exo-splitter` | 6px | 仕切り |
| `--exo-radius-panel` | 6px | パネルの枠 |
| `--exo-radius-control` | 4px | 小さな部品 |
| `--exo-radius-button` | 16px | ボタン（Spectrum 2 に合わせる） |
| `--exo-radius-field` | 8px | 入力欄・メニュー行 |
| `--exo-font-ui` | `"Noto Sans JP", system-ui, sans-serif` | 画面の文字 |

### 4.4 dockview への橋渡し（主なもの）

| dockview | natural |
|---|---|
| `--dv-group-view-background-color` | `--exo-panel-bg` |
| `--dv-tabs-and-actions-container-background-color` | `--exo-panel-header-bg` |
| `--dv-tabs-and-actions-container-height` | `--exo-panel-header-height` |
| `--dv-tabs-and-actions-container-font-size` | 13px |
| `--dv-activegroup-visiblepanel-tab-background-color`・`--dv-inactivegroup-visiblepanel-tab-background-color` | `--exo-panel-tab-active-bg` |
| `--dv-activegroup-visiblepanel-tab-color` | `--exo-chrome-text` |
| `--dv-activegroup-hiddenpanel-tab-color`・`--dv-inactivegroup-*-tab-color` | `--exo-chrome-text-muted` |
| `--dv-activegroup-hiddenpanel-tab-background-color` ほか hidden | transparent |
| `--dv-tab-divider-color`・`--dv-separator-border`・`--dv-paneview-header-border-color` | `--exo-panel-border` |
| `--dv-sash-color` / `--dv-active-sash-color` | transparent / `--exo-drop-target` |
| `--dv-drag-over-background-color` | `--exo-drop-target-soft`（不透明度 0.35） |
| `--dv-drag-over-border-color`・`--dv-drag-over-border` | `--exo-drop-target`（2px 破線） |
| `--dv-dnd-compass-color`・`--dv-dnd-compass-*-cell-color` | `--exo-drop-target`・`--exo-drop-target-soft` |
| `--dv-edge-dock-indicator-color` | `--exo-drop-target` |
| `--dv-floating-box-shadow` | `0 8px 24px color-mix(in srgb, var(--color-shadow) 22%, transparent)` |
| `--dv-floating-border`・`--dv-floating-group-border` | `1px solid var(--exo-panel-border)` |
| `--dv-border-radius`・`--dv-tab-border-radius` | `--exo-radius-panel`・0 |
| `--dv-icon-hover-background-color` | `--color-selection` |
| `--dv-context-menu-background-color`・`--dv-context-menu-color` | `--exo-panel-bg`・`--exo-chrome-text` |

dockview 同梱のテーマクラス（`dockview-theme-light` など）は使わず、natural のクラス 1 つに全部書く。

### 4.5 Spectrum への橋渡し

| Spectrum | natural |
|---|---|
| `sp-theme system` | `spectrum-two` |
| `sp-theme color` | テーマの `scheme`（light / dark） |
| `sp-theme scale` | 設定「文字とボタンの大きさ」: ふつう＝medium、大きめ＝large |
| `sp-theme lang` | `ja` |
| `--spectrum-sans-font-family-stack`・`--spectrum-cjk-font-family-stack` | `--exo-font-ui` |
| `--spectrum-accent-background-color-default`（とホバー・押下） | `--exo-accent`（ホバー・押下は `--color-accent-hover` など役割色） |
| `--spectrum-background-layer-1-color`・`-layer-2-color` | `--exo-panel-bg`・`--exo-frame-bg` |
| `--spectrum-neutral-content-color-default` | `--exo-chrome-text` |
| `--spectrum-neutral-subdued-content-color-default` | `--exo-chrome-text-muted` |
| `--spectrum-focus-indicator-color` | `--color-focus` |
| `--spectrum-negative-*` | `--color-danger` 系 |
| `--spectrum-gray-*`（枠・区切り） | `--exo-panel-border` を基準に段階を作る（N2 で実物を見て決める） |

Spectrum の変数名は版で変わることがある。N2 では「実際にどの変数が効くか」を試して、効いたものだけを書く（効かなかったものは `--mod-<部品>-*` で個別に当てる）。

**N2 の実測（Spectrum 1.12.6、実 Electron、同梱 4 テーマ）**: `bridge-spectrum.css` に残したのは、外すと部品の見た目が変わった変数だけ（`node apps/desktop/test/exo-natural-theme-smoke.mjs --knockout` で 1 つずつ・まとめて外して、ふつうの状態・ホバー・押下・キーボードフォーカスを比べた）。

- 効いた: フォント（`--spectrum-sans-font-family-stack`）、アクセント（`accent-background-color-default/hover/key-focus`、チェックマークが読む `--spectrum-accent-color-900`）、塗りの上の文字（`--spectrum-white` を `--color-on-emphasis` に。Spectrum は白固定で、夜の明るいアクセントの上で読めない）、フォーカスの輪（`--spectrum-focus-indicator-color`）、危険（`negative-background-color-hover/key-focus`、`--spectrum-negative-color-800/900`）、灰色の段階（`gray-25/50/100/200/300/500/700/800/900`）。
- 効かなかった（外した）: `--spectrum-background-base/layer-1/layer-2-color`、`--spectrum-neutral-content-color-*`、`--spectrum-neutral-subdued-content-color-*`（どれも灰色の段階の置き換えで足りる）、`accent-background-color-down`、`accent-content-color-*`、`accent-visual-color`、`accent-color-800/1000`、`negative-background-color-default/down`、`negative-visual-color`、`negative-color-1000`、`gray-75/400/600`。挿入した 15 種の部品では何も変わらなかったもの。別の部品を足して色が残ったら、スモークの色の検査が非テーマ色として出す。
- `--spectrum-cjk-font-family-stack` は設計どおり残すが、今回の部品では外しても変わらなかった。
- 一部は「意味の名前」と「その裏の段」が対になっている（Spectrum は同じ役割を明るい・暗いで別の段に結ぶため）。`--mod-<部品>-*` を使う必要は出なかった。
- 文字とボタンの大きさ: core が `<html data-exo-scale="medium|large">` を書き、natural は読むだけ（`sp-theme scale` と `--exo-target-min` など高さ類）。属性が無い・不明な値は medium。`exo-protocol` は変えない。
- 書体: Noto Sans JP は同梱していない（システムにある場合だけ使われ、無ければ `system-ui`）。同梱は別の段。

### 4.6 書式を守るテスト

- 書き出しの経路（`export-renderer.ts`・`features/export-preview`・`features/export-pdf`）のソースと、そこで読み込む CSS に `--exo-`・`--dv-`・`--spectrum-`・`--mod-` が出てこないこと。
- 同じ原稿を classic と natural で書き出した PDF（またはプレビューの HTML）が同じであること（スモークで 1 本）。

### 4.7 ライブプレビュー（エディタ）の変数

core が既定値を持ち、exo が上書きしてよい変数だけを決める。正本は `apps/desktop/src/features/cm6-editor/renderer/cm6-editor.css`（N2 で今の CM6 の CSS から拾った）。**書き出し（PDF・DOCX・組版プレビュー）はこれらを読まない。**

既定値は「`var(--preview-x, 既定値)` の第 2 引数」として持つ（エディタ要素そのものに宣言すると、祖先で上書きしても負けるため）。exo は `.exo-natural` など祖先で `--preview-*` を設定すれば上書きできる。N2 の natural は見た目を変えないため、上書きしない（`tokens.css` にコメントで例だけ示す）。

| 変数 | 既定値（今の見た目と同じ） | 使う所 |
|---|---|---|
| `--preview-paper-bg` | `var(--color-surface-input)` | 紙の背景（`.maginalia-cm6`） |
| `--preview-ink` | `var(--color-ink-document)` | 本文の文字色 |
| `--preview-quote-bg` | `var(--color-accent-surface)` | 引用（`.cm-mg-quote`）の背景 |
| `--preview-quote-rule` | `var(--color-accent-border)` | 引用の罫（左の線、インライン表示の下線） |
| `--preview-quote-ink` | `var(--color-ink-quote)` | 引用の文字色 |
| `--preview-note-ink` | `var(--color-ink-secondary)` | 注（`.cm-mg-note`）の文字色 |
| `--preview-ruby-ink` | `inherit`（現状は指定なし） | ルビ（`.cm-mg-ruby rt`）の文字色 |
| `--preview-max-width` | `none`（現状は指定なし） | 本文の最大幅（`.cm-content`） |
| `--preview-font-body` | `"Yu Mincho", "YuMincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", serif` | 本文の書体（`.cm-scroller`） |
| `--preview-font-size` | `16px` | 本文の大きさ（`.maginalia-cm6`） |
| `--preview-line-height` | `1.8` | 本文の行間（`.cm-scroller`） |

---

## 5. ネイティブウィンドウ（exo 側の機能）

### 5.1 種類

| 種類 | 何か | 作り方 |
|---|---|---|
| メインのウィンドウ | 上の帯が OS のタイトルバーを兼ねる | main の BrowserWindow に `titleBarStyle: "hidden"` ＋ `titleBarOverlay`（色は `--exo-dock-bg`・`--exo-chrome-text` から。テーマ変更時に `setTitleBarOverlay` で更新）。上の帯の空き所に `-webkit-app-region: drag`、ボタン・入力バーは `no-drag`。classic のときは今のままの枠 |
| パネルの別ウィンドウ | パネル（または枠ごと）を OS のウィンドウにする | `window.open("exo/natural/window.html?w=<id>", "natural-<id>")`。同じ出所・同じレンダラー処理で開く。子は natural のパネルホストだけを読み込み、`window.opener` 経由で exo protocol の窓口を受け取り、パネルを**子の文書の中で作り直す** |
| 専用作業ウィンドウ | レビュワー、書き出し（#118）、設定、MOD 管理（§1.5） | 同じ仕組み（同じレンダラー処理の子ウィンドウ）。種類ごとに 1 枚。中身は各機能の view（exo protocol の `mountServiceView`）。natural は枠・開け閉め・位置の記憶だけ |

### 5.2 流れ（パネルを別ウィンドウにする）

1. 利用者が「操作」→「別のウィンドウで開く」（またはコマンド `natural.panel.openInWindow`）。
2. natural は dockview からそのパネル（枠ごとのときは枠の全パネル）を取り除き、`dispose()` する。
3. `window.open` で子を開く。大きさと位置は前回の値（無ければメインの右隣、画面からはみ出さないよう補正）。
4. 子は読み込み後、`window.opener.__maginaliaExoHost.attach(windowId)` を呼び、パネル定義と exo protocol の窓口を受け取る。子の中に `sp-theme` と小さな dockview（タブでまとめるため）を作り、パネルを `create({ document: 子の document, exo })` する。
5. テーマ変更は本体から子へ通知し、子は CSS 変数と `sp-theme color/scale` を更新する。
6. 子を閉じる（× または「メインのウィンドウに戻す」）と、本体は `beforeunload`／`closed` を見てパネルを元の場所（覚えておいた位置。無ければ既定のドック）に作り直す。
7. 本体（メインのウィンドウ）を閉じるときは、子をすべて閉じ、別ウィンドウの位置は配置に保存する。

### 5.3 main 側の変更（core の小さな変更、exo の外）

- `setWindowOpenHandler` を「すべて拒む」から「`exo/<id>/window.html` だけ許し、ほかは拒む」に変える。許すときの `overrideBrowserWindowOptions`: `autoHideMenuBar: true`、`backgroundColor`（テーマの canvas）、`minWidth: 280`、`minHeight: 200`、`webPreferences` は本体と同じ（contextIsolation・sandbox、preload は付けない。子は opener 経由でしか core に触れない）。
- 子ウィンドウの位置・大きさの補正（画面の外に出ない、取り外した画面の上だったら主画面へ）は main の `screen` で行い、exo protocol に `windows.clampBounds(bounds)` を足す。
- これは exo protocol の「足すだけ」の変更（`windows` 窓口: `open`・`close`・`focus`・`clampBounds`・`onDidClose`）。

### 5.4 決まりごと

- **文書（md）は中央ペインから出さない**（浮かせ・別ウィンドウにしない。§1.5）。同じ文書を 2 か所で編集できる状態も作らない（#60 の受け入れ条件）。並べたいときは中央ペインを左右・上下に分ける。
- 別ウィンドウの中の文字入力は、子の文書の中の部品で受ける（DOM を運ばないので IME の問題が出にくい）。
- ショートカットは子ウィンドウでも core の `keybinding-service` を通す（子の `keydown` を本体に渡す）。Ctrl+K（入力バー）は子でも開き、本体の入力バーを前に出す。
- N5 の実装で決めたこと（正は `specs/natural-windows.md`）: 窓は main の 1 回限りの許可を取ってから開く。子の Ctrl+W は子だけを閉じる。別ウィンドウの中はタブだけ（分割なし）。専用作業ウィンドウの位置は配置に入れずアプリ全体で覚える。画面の形を切り替えて枠が変わるときは、本体の窓を作り直す。
- 別ウィンドウの数に上限は設けないが、`app.getAppMetrics()` でメモリを測るスモークを 1 本置く（子 3 枚で +30MB 以内を目安）。

---

## 6. 配置（レイアウト）の保存形式

### 6.1 ファイル（PO 2026-12-18: 配置はプロジェクトごとに保存）

| 何 | 場所 | 中身 |
|---|---|---|
| プロジェクトの配置（自動保存） | `<プロジェクト>/.maginalia/exo/natural/layout.json` | 下の形式 1 つ。そのプロジェクトを開いている間の変更を 1 秒まとめて保存。プロジェクトと一緒に持ち運べる（バックアップにも入る） |
| 既定の配置 | `userData/exo/natural/default-layout.json` | 設定の「今の配置を既定にする」で保存。配置の無いプロジェクト・新しいプロジェクトはこれで開く。無ければ同梱の「執筆」 |
| 名前付きの配置（ワークスペース） | `userData/exo/natural/workspaces.json` | 下の形式の配列。同梱の「執筆」「引用集め」「校正」「原稿だけ」は読むだけ |
| 書き出した配置 | 利用者が選ぶ場所の `*.maginalia-layout.json`（中身は JSON） | 設定の「配置を JSON で書き出す」「JSON から読み込む」。人に渡せる（#56） |
| プロジェクトを開いていないとき（Workdesk） | `userData/exo/natural/layout.json` | 同じ形式 |

- natural はファイルに直接触れない。読み書きは exo protocol の `storage` に `scope: "project" | "app"` を足して core に頼む（core がパスを決める。プロジェクトの `.maginalia/` の扱いは今の `export-presets.json` と同じ）。
- 設定パネル（natural の「見た目」）に「配置」の項目を置く: 今の配置を既定にする／既定に戻す／JSON で書き出す…／JSON から読み込む…。同じものをコマンド（`natural.layout.makeDefault`・`natural.layout.reset`・`natural.layout.export`・`natural.layout.import`）と「表示」メニューの「配置 ▸」にも出す。
- 読み込んだ JSON は §6.2 の検査を通してから当てる。当てる前に「今の配置を置き換えます」と確認し、置き換え前の配置を 1 つ取っておいて「元に戻す」を出す。

パス・個人の情報・選択範囲・フォーカスの位置は入れない（#56 の受け入れ条件）。

### 6.2 形式

```json
{
  "format": "maginalia-exo-layout",
  "version": 1,
  "exo": "natural",
  "name": "執筆",
  "scope": "project",
  "dock": { "...": "dockview の toJSON() の結果（popoutGroups は除く）" },
  "limits": { "sideStacksMax": 3, "bottomMaxRatio": 0.3333 },
  "windows": [
    {
      "id": "w1",
      "panels": ["core.shelf", "core.notes", "core.properties"],
      "active": "core.shelf",
      "bounds": { "x": 1640, "y": 80, "width": 680, "height": 620 },
      "returnTo": { "group": "right-top", "index": 0 }
    }
  ],
  "closed": ["core.writing-stats"],
  "settings": { "scale": "medium" }
}
```

- パネルの id は view id（`core.*`、`mod.<modId>.<viewId>`）。
- 読み込んだ配置が制限（左右 3 段・下ペインは分割なしで 1/3 まで）を超えていたら、超えた段や下ペインの分かれた枠は 1 つの枠にタブとしてまとめ、下ペインは 1/3 に縮めて当てる（壊さずに直す）。
- 復元するとき、無いパネル（MOD を外した等）は飛ばし、「見つからなかったパネル: 〇〇」と通知を 1 回だけ出す。配置そのものは壊さない（#56・#60 の受け入れ条件）。
- `version` が新しすぎる・壊れている → 既定の配置で立ち上げ、元のファイルは `layout.broken-<日時>.json` に残す。
- dockview の `toJSON()` の形が dockview の版で変わったときに備え、`dock` の読み込みは try で包み、失敗したら既定の配置に戻す。
- 今の classic の `maginalia.workbench.layout.v1`（localStorage）は classic のもの。natural は読まない。

### 6.3 同梱の配置

| 名前 | 左 | 中央 | 右 | 下 |
|---|---|---|---|---|
| 執筆（既定） | ファイル＋見出し | 原稿 | 本棚＋注と引用＋文書の情報、執筆の記録＋書き出し | 検索結果＋引用の一覧＋書き出し前のチェック（閉じた状態） |
| 引用集め | ファイル | 原稿 | 本棚（広め）＋取り込み・確認 | 引用の一覧 |
| 校正 | 見出し | 原稿＋仕上がり（左右に分ける） | 注と引用＋書き出し前のチェック | なし |
| 原稿だけ | なし | 原稿 | なし | なし（ヘッダー・フッター・コンテキストメニューバーは残す） |

---

## 7. 画面（Figma との対応）

| Figma のページ | 中身 | 実装の段 |
|---|---|---|
| N0 基本の画面要素（PO 定義 2026-12-18） | **正の画面**。N0-a: ヘッダー（メニューバー付き）・フッター・左右下ペイン・中央ペイン・コンテキストメニューバー（要素名のラベル付き）。N0-b: 中央ペインを左右に分割、右クリックのコンテキストメニュー、コマンドパレット（「hyouji」で表示の命令） | N3 |
| natural 部品 | `natural/PanelTab`（dockview のタブ）、`natural/MenuItem`（sp-menu-item）、`natural/ChromeButton`（sp-button） | N2・N3 |
| N0 旧案（PO 定義の前） | 旧案。N1〜N3 のページはこの旧案から作ったので、ヘッダーに「ウィンドウ ▾」が残り下ペインが無い。並び方は N0 基本の画面要素を正とする。上の帯（ロゴ・現在地・入力バー・配置・ウィンドウ・書き出す・設定・OS の操作）、左のドック（ファイル＋見出し）、中央（文書のタブ・机・原稿）、右のドック（本棚＋注と引用＋文書の情報、執筆の記録）、状態バー（右端に「配置を初期に戻す」） | N3 |
| N1 浮かせる・まとめる | N1-a: 浮かせた「執筆の記録」、「見出し」をドラッグして「本棚」の枠にまとめる途中（落とす先の強調、5 方向ガイド、説明の吹き出し）。N1-b: パネルの「操作」メニュー（浮かせる／別のウィンドウで開く／右のドックへ移す／下の段へ移す／ほかの枠とまとめる ▸／このパネルを閉じる／配置を初期に戻す） | N3 |
| N2 ネイティブウィンドウ | 2 画面のデスクトップ。メイン（上の帯が OS のタイトルバーを兼ねる）、別ウィンドウ「本棚・注と引用」（OS 標準の枠、「メインのウィンドウに戻す」）、専用作業ウィンドウ「書き出し」 | N5 |
| N3 テーマ切替（CSS 変数） | 同じ画面を 4 テーマで。見た目の設定パネル（画面の形: natural／classic、テーマ、文字とボタンの大きさ、「書式は変わらない」の説明） | N2 |

Figma の変数のコード名（`var(--color-*)`・`var(--exo-*)`）は §4 と一致させてある。Figma から取り込むときは `get_variable_defs` の結果を `exo/natural/src/styles/tokens.css` と突き合わせる。

---

## 8. 既存 issue の統合

PO 方針「既存の issue は natural に統合」。natural の親 issue（epic）を 1 つ立て、下の issue を子としてリンクする（N1 で行う）。

N6 を終えた時点（2026-12-24）の状態。「済み」は `dev-natural` に向けた PR に入っているという意味で、issue を閉じるのは、マージと Windows 実機の確認のあと。

| issue | 題 | natural での扱い | 状態 |
|---|---|---|---|
| #113 | UI 抜本刷新（Figma トークンとシェル再構築） | natural そのもの | N1〜N6 で済み。Windows 実機の確認待ち |
| #60 | ドック・分割・浮かせる・別ウィンドウ | dockview ＋ §5 | 済み（N3・N5） |
| #56 | 見た目と持ち運べる配置 | §6 の配置の保存・書き出し、テーマ | 済み（N2・N4） |
| #53 | アイコンの一覧（command / view） | `exo/natural/src/icons.ts`。Spectrum workflow アイコンを、機能・組・パネルの id で引く。P7 の例外のほかは文字を添え、無いものは文字だけ | natural は済み（N6）。classic の画面には付けていない |
| #115 | renderer の main.ts 分割 | natural は main.ts に依存しない。exo protocol を通す分だけ分けた | 一部。残りは classic 側のリファクタとして別に行う |
| #119 | ファイルエクスプローラー刷新 | natural の「ファイル」パネル | 済み（`specs/natural-files.md`）。classic と同じ操作に、ドラッグでの移動、キー操作、ARIA tree まで。複数選択と、名前を変えたときのリンクの書き換えは残り |
| #118 | 書き出しを独立した臨時ウィンドウに | 専用作業ウィンドウ（§1.5） | 窓は済み（N5）。仕上がりのプレビューは残り |
| #55 | 文脈パネルのピン留めコマンド | 「機能の一覧」とパネルごとの操作の帯で、機能には届く | 残り（ピン留めと並べ替えは作っていない） |
| #117 | 本棚の検索・挿入をカーソル位置の浮き窓に | natural の浮かせたパネル | 残り |
| #44 | 中央の本棚ビュー・コレクションビュー | 中央ペインは md だけなので、下ペインか別ウィンドウのパネルとして作る | 残り |
| #50 | 浮き窓の「意味を調べる」 | natural の浮かせたパネルの仕組みを使う | 残り |
| #74 | 分岐を保持する永続 Undo/Redo Tree | core（#74 そのもの）。natural はヘッダーの取り消し・やり直しボタンから使うだけ（§10.1） | 関連のみ |
| #72 | ライブプレビューを主画面に | core（エディタ）の話 | 関連のみ |

### 8.1 全機能に届くこと（N6）

- **到達マップ**: [`exo-natural-access-map.md`](exo-natural-access-map.md)。`node exo/natural/scripts/build-access-map.mjs` で作り直す。`--check` と vitest が、最新であることと「届かない機能 0 件」を確かめる。
- **メニューと「機能の一覧」パネル**（ヘルプ → 機能の一覧を開く）は、どちらも `packages/toolkit/src/functions.ts` の表 1 つから作る。新しいコマンドは登録するだけで並ぶ。知らない id（MOD）はヘルプに入る。
- **押せるのに見えない機能をなくす**: 作成・名前の変更などの入力欄が、隠れた classic の画面に出ていた。classic が出ていないときは、core が小さな入力の窓（`name-dialog.ts`）で聞く。classic の部品を動かすだけのコマンドは `when` に `screen.classic` を持ち、natural では出さない。
- **exo protocol 1.4**: パネルの行に右クリックの操作（`menu`）と選ぶだけの操作（`select`）、画面の状態に知らせ（`notice`）を足した。どれも無くてよい項目なので、1.3 までの exo はそのまま動く。
- **日本語の名前**: core がまだ英語で名付けているコマンドは、natural の `words.ts` で言い換える。コマンドパレットには core の名前が出る。

---

## 9. 段取り（実装 prompt と内部版）

内部の開発版はアルファベットで付ける（PO 2026-12-18）。

| 段 | 内部版 | 中身 | prompt |
|---|---|---|---|
| N1 | natural-a | この設計書をリポジトリへ。`packages/exo-protocol`（型と、今の core を包む実装）、exo の切り替え（`activeExo`、classic 既定）、rescue（パレット＋エディタ）、natural の空の殻（dockview に原稿 1 枚）、境界テスト、親 issue | `prompts/N1-foundation.md` |
| N2 | natural-b | テーマ: `--exo-*`、dockview と Spectrum の橋渡し、`sp-theme`、大きさ（ふつう／大きめ）、書式を守るテスト、`--preview-*` の一覧 | `prompts/N2-theme.md` |
| N3 | natural-c | ドック本体: 全パネル、上の帯、状態バー、「操作」メニュー、浮かせる、まとめる、初期に戻す、`natural.*` コマンドと読み | `prompts/N3-dock.md` |
| N4 | natural-d | 配置の保存・復元・ワークスペース・書き出し／読み込み・壊れたときの復帰 | `prompts/N4-layout.md` |
| N5 | natural-e | ネイティブウィンドウ: メインの titleBarOverlay、パネルの別ウィンドウ、臨時ウィンドウの枠 | `prompts/N5-native-window.md` |
| N6 | natural-f | 到達マップ（natural 版）で「届かない機能 0 件」、アイコン一覧（#53）、メモリの測定、既定 exo を natural にするかの判断材料 | `prompts/N6-reach-and-polish.md` |

N2 と N5 は N1 の後なら並行できる（PO「ネイティブウィンドウも並行して」）。N5 の main 側の変更（§5.3）は N3 の前でもよい。

---

## 10. 決めてほしいこと

| # | 内容 | 推薦 |
|---|---|---|
| D-NAT-01 | 標準 exo の名前を natural に（D-EXO-05 の決着） | **決定**: natural（PO 2026-12-18） |
| D-NAT-02 | 別ウィンドウは dockview の popout を使わず natural が自分で開く | そうする（Spectrum が壊れるため。試作で確認） |
| D-NAT-03 | 文書は中央ペインから出さない（浮かせ・別ウィンドウにしない。並べるのは分割）。エディタは別ウィンドウにしない | **決定**（PO 2026-12-18） |
| D-NAT-04 | Spectrum は 1.12 系の `spectrum-two` を使い、2.0（ベータ）は正式版が出てから | そうする |
| D-NAT-05 | 既定の exo を natural に切り替える時期 | N6 の後、実機で 1 週間使ってから |
| D-NAT-06 | 上の帯を OS のタイトルバーと一体にする（natural のときだけ） | そうする（縦の場所が 30px ほど空く） |
| D-NAT-07 | natural の PR の向き先 | **決定**: 統合ブランチ `dev-natural`（最新の dev0.2.x から作る。PO 2026-12-18） |
| D-NAT-08 | 戻る・進む／履歴ツリー | **決定**: ヘッダーに取り消し・やり直しのボタンを置く。履歴ツリーのパネルは置かない（PO 2026-12-18）。#74 の Undo ツリーの仕様は変えない |

### 10.1 取り消し・やり直しと Undo ツリー

PO の決定（2026-12-18）: 画面には取り消し・やり直しのボタンを置く（ヘッダーの現在地の左）。履歴ツリー（樹形図）のパネルは置かない。

- ボタンは今ある `maginalia.editor.undo`／`maginalia.editor.redo` を呼ぶだけ。押せるかどうか（取り消せるか・やり直せるか）を exo protocol の state に足して、押せないときは薄くする。
- **Undo ツリーそのもの（issue #74）の仕様は変えない**。#74 が入ると、取り消し・やり直しは枝を消さない動き（A→B→C で B へ戻して D を書くと C の枝も残る）になり、ボタンもそのまま使える。
- 履歴ツリーのパネルは、後で必要になったら足す（そのときは右ペインに置く設定パネルの 1 つとして、#74 の state を読んで描くだけにする）。
- 容量: **約 200MB で決定**（#74 のとおり。PO 2026-12-18）。プロジェクト単位か文書単位かアプリ全体か、圧縮後の実使用量で数えるかは #74 の設計で決める。

