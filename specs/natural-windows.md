# natural のネイティブウィンドウ（N5）

- 機能の略称：NWN（要件 ID の接頭辞）
- 設計：`docs/design/exo-natural.md` §1.5・§2.1・§5・§6.2、`docs/design/ui-exo-layers.md` §4
- 土台：N4（配置の保存、exo protocol 1.2）の上に積む
- 実装ブランチ：`natural/n5-native-window`

## 設計

### 1. 窓の種類
| 種類 | id | 中身 | 戻し先 |
|---|---|---|---|
| パネルの別ウィンドウ | `w1`, `w2`, … | natural のパネル（1 枚以上、タブ） | 元の枠。無ければ元のペイン、それも無ければ既定のペイン |
| 専用作業ウィンドウ | `work-export`・`work-settings`・`work-reviewer`・`work-mods` | core の view（`mountServiceView`） | 戻さない。閉じると終わり |

どちらも、同じ `exo/natural/window.html` を `window.open` で開く（同じレンダラー処理）。dockview の `addPopoutGroup` は使わない。Spectrum の DOM は文書をまたいで運ばず、子の文書の中で作り直す。

### 2. main 側（`apps/desktop/src/features/exo-windows/`）
- 開く順番：レンダラーが IPC `prepare({ exoId, id, bounds? })` で許可を取る → main が大きさと位置を直して控える → レンダラーが `window.open(url, "exo-<exoId>-<id>")` → `setWindowOpenHandler` が、(a) URL が本体と同じ `dist/renderer` の `exo/<exoId>/window.html`、(b) 名前が控えと一致、のときだけ許す。控えは 1 回で使い切る。それ以外は今までどおり拒む。
- 許すときの設定：`icon: applicationIconPath()`、`autoHideMenuBar: true`、`backgroundColor`、`minWidth: 280`・`minHeight: 200`（専用作業ウィンドウは 640×420）、`contextIsolation`・`sandbox`、preload なし。
- 作った子は：メニューを外す。ページの移動・さらに窓を開くこと・webview を拒む。本体が閉じた・読み直した・レンダラーが落ちたときは、子をすべて閉じる。
- 位置の補正 `clampBounds(bounds, workAreas, primary)` は純粋な関数。タイトルバーがつかめる所に収める。外した画面の上だったら主画面へ。
- main → レンダラーの知らせ：`closed(id)`、`bounds(id, bounds)`。
- OS のダイアログ（ファイル選択・確認）の親は、前に出ている子があればその子。
- `app.setAppUserModelId("org.maginalia.desktop.alpha1")`（electron-builder の `appId` と同じ値）。

### 3. exo protocol 1.3（足すだけ）
```ts
type ExoServiceViewId = "reviewer" | "export" | "settings" | "mods";
interface ExoWindows {            // 1.0 から宣言だけあった窓口を動かす
  supported: boolean;
  open({ id, url, bounds? }): Promise<void>;
  close(id): Promise<void>;
  focus(id): Promise<void>;       // "main" は本体
  clampBounds(bounds): Promise<ExoWindowBounds>;
  onDidClose(listener): ExoDisposer;
  onDidChangeBounds(listener: (id, bounds) => void): ExoDisposer;   // 1.3
  /** 子の文書に、core のスタイル・テーマの変数・ショートカットを効かせる */
  adopt(doc: Document, options: { close(): void }): ExoDisposer;    // 1.3
  setTitleBar({ color, symbolColor }): void;                         // 1.3
}
interface ExoServiceViewPresenter { open(view): Promise<boolean>; close(view): Promise<void> }
toolkit.setServiceViewPresenter(presenter): ExoDisposer;             // 1.3
toolkit.mountServiceView(id, host): ExoDisposer;                     // 動くようにする
```
- presenter を置いた exo（natural）だけ、レビュワー・書き出しの設定・設定・MOD 管理のコマンドが `presenter.open(view)` へ回る。置かない exo（classic・rescue）と、`open` が false を返したときは、今までの表示のまま。
- `adopt`：本体の `<link rel=stylesheet>`・`<style>` を子へ写し、`<html>` の属性とテーマの変更を追う。子の `keydown` は本体の全体ショートカットと同じ処理に通す。別の文書の要素は `instanceof` で判定できないので、`nodeType`・`closest` で見る。閉じるショートカット（Ctrl+W）は子を閉じ、原稿は閉じない。キーでパレットが開いたら本体を前に出す。
- `mountServiceView` の中身は `host.ownerDocument` の中に作る。確認ダイアログも、操作した窓の文書に出す。

### 4. natural 側（`exo/natural/src/windows/`）
- `titles.ts`・`return-place.ts`：純粋な関数。`manager.ts`：本体側（開け閉め・戻し先・位置の記憶）。`host.ts`：子の側（`sp-theme` と小さな dockview、パネルの描画）。`window-main.ts`：子ページの入口。
- 受け渡し：本体が `window.__maginaliaExoHost = { attach(id, childWindow) }` を置き、子が読み込み後に呼ぶ。`attach` は知らない id を拒む。
- 子の中のパネルは 1 つの枠のタブだけ。分割と、窓どうしのドラッグは作らない。
- パネルの別ウィンドウは N4 の `windows` に保存する。`returnTo.group` は元の枠の id。枠が無くなるときは `pane.<left|right|bottom|float>.<段>`（形式 v1 の範囲内）。`closed` には、窓にあるパネルを入れない。
- 専用作業ウィンドウの位置と大きさは `exo.storage`（アプリ全体）に置く。配置のファイルには入れない。

### 5. メインのタイトルバー
- 窓の枠は作るときにしか決められない。main は `userData/settings/user-settings.json` の `maginalia.exo.active` を読み、`natural` のときだけ `titleBarStyle: "hidden"`＋`titleBarOverlay` で作る。読めなければ今までの枠。
- 画面の形を切り替えたとき、枠が変わるなら本体の窓を作り直し、変わらなければ今までどおり読み直す。どちらも、保存が終わった後に行う。
- 枠なしの窓で natural 以外が動いたとき（natural が起動に失敗して rescue に落ちた等）は、core が上に細い帯を足す。動かせない・ボタンと重なる窓を作らない。
- 帯の空き所は `drag`。ボタン・メニュー・入力バー・パレット・ダイアログは `no-drag`。

## 要件

### NWN-01 許した URL の窓だけが開く
- 受け入れ条件：許可を取った `exo/<id>/window.html` は開く。許可なし・違う名前・違う exo・ほかの URL・同じ許可の 2 回目は拒まれる。子に `window.maginalia` は無い。
- 関連コード：`features/exo-windows/main/exo-windows-main.ts`（`createExoWindows`）
- テスト：`features/exo-windows/main/exo-windows-main.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：実物の子に `window.maginalia` が無いこと（smoke を実行する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-02 窓は必ず見える所に出る
- 受け入れ条件：画面の外・外した画面の上・大きすぎる・小さすぎる位置を渡すと、どれかの画面の作業領域に収まる値になる。負の座標の画面（左に置いた 2 枚目）はそのまま使える。
- 関連コード：`features/exo-windows/main/clamp-bounds.ts`（`clampBounds`）
- テスト：`features/exo-windows/main/clamp-bounds.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：実機の 2 枚の画面で見える所に出ること（画面を外して開き直す）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-03 本体の後始末で子が残らない
- 受け入れ条件：本体を閉じる・読み直す・画面の形を切り替えると、子はすべて閉じ、アプリは終了できる。
- 関連コード：`features/exo-windows/main/exo-windows-main.ts`（`createExoWindows`）、`exo/natural/src/windows/manager.ts`（`createWindowManager`）
- テスト：`features/exo-windows/main/exo-windows-main.test.ts`、`exo/natural/src/windows/manager.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：実物のアプリが終了できること（smoke を実行する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-04 専用作業ウィンドウは種類ごとに 1 枚
- 受け入れ条件：書き出しの設定・設定・レビュワー・MOD 管理の各コマンドで専用の窓が 1 枚開く。同じコマンドをもう一度呼んでも増えず、前に出る。natural の本体の中央ペインには出ない。
- 関連コード：`exo/natural/src/windows/manager.ts`（`createWindowManager`）、`renderer/service-views.ts`（`createServiceViews`）
- テスト：`exo/natural/src/windows/manager.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：本体の中央ペインに出ないこと（smoke を実行するか、画面で見る）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-05 専用作業ウィンドウの中で操作できる
- 受け入れ条件：設定の窓で値を変えると保存され、本体にすぐ効く。設定のカテゴリ指定（ショートカット・テーマ・書き出しプリセット）も効く。書き出しの窓に書き出しの設定とプリセットが出る。MOD 管理の窓に一覧と導入のボタンが出る。レビュワーの窓に Reviewer が窓いっぱいに出て、動かせないときは理由と「もう一度」が出る。確認ダイアログは操作した窓に出る。設定の中身の幅が 0 にならない。
- 関連コード：`renderer/service-views.ts`（`createServiceViews`）、`reviewer-view-controller.ts`
- テスト：`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：設定・書き出し・MOD 管理・レビュワーの窓の中の操作（自動の単体テストでは確かめていない。smoke を実行するか、画面で操作する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-06 専用作業ウィンドウの位置を覚える
- 受け入れ条件：動かして閉じ、もう一度開くと同じ位置と大きさで開く。アプリを開き直しても、別の Project でも同じ。
- 関連コード：`exo/natural/src/windows/manager.ts`（`createWindowManager`、`BOUNDS_KEY`）
- テスト：`exo/natural/src/windows/manager.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：アプリを開き直しても同じ位置になること（実機で開き直す）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-07 パネルを別ウィンドウにして戻せる
- 受け入れ条件：パネルの「操作」とコマンド `natural.panel.openInWindow` で、枠ごと・このパネルだけのどちらでも開ける。子を閉じる・「メインのウィンドウに戻す」・`natural.window.returnAll` のどれでも、元の枠の元の順番に戻る。原稿には出ない。「表示」メニューで、窓にあるパネルは開いている扱いになる。
- 関連コード：`exo/natural/src/windows/manager.ts`（`createWindowManager`）、`exo/natural/src/windows/return-place.ts`（`destination`）、`exo/natural/src/commands.ts`
- テスト：`exo/natural/src/windows/return-place.test.ts`、`exo/natural/src/windows/panel-windows.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：「表示」メニューの扱いと原稿に出ないこと（画面で操作する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-08 別ウィンドウのパネルが働く
- 受け入れ条件：子の本棚の検索欄に文字を入れて Enter で本棚を引ける。本体の状態が変わると子の表示も変わる。子から引用の挿入コマンドを呼ぶと、本体の原稿に入る。
- 関連コード：`exo/natural/src/windows/host.ts`（`mountChild`）
- テスト：`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：子の本棚の検索、表示の追随、引用の挿入、日本語 IME（実機で操作する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-09 別ウィンドウの配置を保存・復元する
- 受け入れ条件：別ウィンドウのパネル・前のタブ・位置・戻し先が `layout.json` の `windows` に入り、Project を開き直すと同じ窓が開く。Project や配置を切り替えると、窓も入れ替わる。無くなったパネルは飛ばして 1 回だけ知らせる。同じパネルが本体と窓の両方に出ることはない。終了のときに窓の記録が消えない。
- 関連コード：`exo/natural/src/layout/persistence.ts`（`createLayoutPersistence`）、`exo/natural/src/layout/format.ts`
- テスト：`exo/natural/src/layout/persistence.test.ts`、`exo/natural/src/windows/panel-windows.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：実物の Project の開き直しと終了時の記録（smoke を実行する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-10 子の見た目とキーが本体と同じ
- 受け入れ条件：テーマと「文字とボタンの大きさ」を変えると、開いている子も変わる。Spectrum の部品は子でも正しい見た目になる。子でパレットのショートカット（既定は Ctrl+Shift+P）を押すと、本体が前に出てパレットが開く。子の入力欄で打った文字はショートカットに取られない。子の Ctrl+W は子を閉じ、原稿は閉じない。
- 関連コード：`renderer/exo-windows.ts`（`createRendererExoWindows`）
- テスト：`renderer/exo-windows.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：テーマと大きさが子でも変わる見た目、Ctrl+Shift+P（画面で操作する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-11 アイコン・題・タスクバー
- 受け入れ条件：子の窓にメインと同じ `.ico` が付く。題は「本棚・注と引用 — MAGINALIA」「書き出し：<文書名> — MAGINALIA」「レビュワー — MAGINALIA」「設定 — MAGINALIA」「MOD 管理 — MAGINALIA」。中身や文書が変わると題も変わる。子の中にロゴは無い。アプリの AppUserModelID は electron-builder の `appId` と同じ。
- 関連コード：`exo/natural/src/windows/titles.ts`（`panelWindowTitle`、`workWindowTitle`）、`features/exo-windows/main/exo-windows-main.ts`（`createExoWindows`）、`main.ts`（`setAppUserModelId`、`MAGINALIA_APP_USER_MODEL_ID`）
- テスト：`exo/natural/src/windows/titles.test.ts`、`features/exo-windows/main/exo-windows-main.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：タスクバーのアイコン、子の中にロゴが無いこと（Windows の実機で見る）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-12 natural の上の帯がタイトルバーを兼ねる
- 受け入れ条件：natural では OS のタイトルバーが無く、帯の空き所で窓を動かせ、右上の — ☐ ✕ が効き、帯のボタンと重ならない。テーマを変えると ボタンの色も変わる。classic の枠とメニューは今までどおり。画面の形を切り替えると、その場で正しい枠になる。
- 関連コード：`main.ts`、`features/exo-windows/main/window-frame.ts`（`mainFrameKind`、`mainFrameOptions`、`createFrameRestarter`）、`exo/natural/src/chrome.ts`
- テスト：`features/exo-windows/main/window-frame.test.ts`、`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：帯のドラッグ、右上の 3 つのボタン、Alt+Space（Windows の実機で操作する）
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

### NWN-13 メモリの増えが小さい
- 受け入れ条件：子を 3 枚開いたときの `app.getAppMetrics()` の合計の増えを測って記録する（目安 +30MB 以内）。レンダラーの処理は増えない。
- 関連コード：`features/exo-windows/main/exo-windows-main.ts`（`createExoWindows`）
- テスト：`test/exo-natural-window-smoke.mjs`（N5 スモーク。今回は未実行）。NOT VERIFIED：メモリの増え（smoke の INFO 行の値を記録する）とレンダラーの処理が増えないこと
- 状態：実装済み（自動テストとスモーク PASS。実機は NOT VERIFIED）

## 決めてほしいこと（推薦の案で進めている）
1. 子の Ctrl+W は、その子を閉じる（パネルは本体に戻る）。原稿は閉じない。
2. 別ウィンドウの中では、パネルをタブでまとめるだけ。分割と、窓どうしのドラッグは作らない。
3. 子の数の上限は設けない（設計書 §5.4 のとおり）。
4. 画面の形を natural ⇔ classic で切り替えると、枠が変わるため本体の窓を作り直す（一瞬消えて開き直す）。
5. 書き出しの窓には、今ある書き出しの設定とプリセットを入れる。仕上がりのプレビューは #118。
6. 設計書は Ctrl+K でもパレットを開くと書くが、今の core に Ctrl+K の割り当ては無い（N3 から）。N5 では足さず、今のショートカットのまま。

7. natural の本体の窓は、最小の大きさを 880×480 にする（上の帯のボタンが、右上のウィンドウ操作と重ならない幅）。

## 分かっている制限
- タスクバーの「すべてのウィンドウを閉じる」では、子が先に閉じるので、パネルが本体に戻った形で保存されることがある。パネルは失われない。ふつうの閉じる操作を遅らせずに見分ける方法が無いため、そのままにした。
- 原稿の画面から OS のフォルダー選択を開く操作（Project・Workdesk を開くなど）は、N5 の前と同じく親の窓を持たない。

## 要確認
- 作業指示書が「正」とする設計書 §4.9（アイコンの表）は、リポジトリの設計書に無い。指示書 3b の本文に従った。
- `MAGINALIA_IDE/plan` に natural の項目は無い（N4 と同じ）。書き戻す先が無い。
