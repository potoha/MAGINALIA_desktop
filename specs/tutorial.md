# チュートリアル（浮かぶ案内と代わりの操作）

- 機能の略称：TUT（要件 ID の接頭辞）
- もと：PO「チュートリアルをリッチに。初級、基礎、応用の 3 段階。フローティングオブジェクトとコマンド操作によって半自動で進む。とりあえず基礎だけ」（2026-12-26）
- 状態：**基礎だけ実装済み。** 初級と応用は「準備中」と出る。Windows の実機は未確認。
- 実装：`apps/desktop/src/features/tutorial/`。筋書きは `shared/basics.ts`、進み方は `shared/engine.ts`、カードと枠は `renderer/`。
- 初回設定の後に開く「マキナの置き手紙」（sample-a〜d）は変えていない。

## 用語

- **カード**：画面の上に浮かぶ案内。
- **枠**：今押すボタンを囲む線。クリックは下のボタンに届く。
- **代わりにやる**：カードのボタン。人が押すのと同じ命令（command ID）を実行する。

## 要件

### TUT-01 始め方

「ヘルプ」メニュー、「すべての機能」、コマンドパレットの「チュートリアルをえらぶ…」（`maginalia.tutorial.open`）で段階を選ぶ。`maginalia.tutorial.basics` は基礎を直接始める。初回設定の直後には、段階を選ぶカードが 1 回だけ自動で出る。classic・natural・シンプルで同じに動く。
- 関連コード：`features/tutorial/manifest.ts`（`TUTORIAL_OPEN`、`TUTORIAL_BASICS`）；`features/tutorial/renderer/register.ts`（`registerTutorial`）；`application-menu-contract.ts`；`renderer/main.ts`（初回設定の直後の `tutorial-entry`）
- テスト：`features/tutorial/shared/tutorial.test.ts`（カードの命令は開いている間だけ使えること）；`test/tutorial-smoke.mjs`（`npm run smoke:tutorial`。2027-01-01 PASS）（段階の選択）。NOT VERIFIED：ヘルプメニューと「すべての機能」から開くこと、初回設定の直後に 1 回だけ出ること、3 画面で同じに動くこと（アプリで操作する）

### TUT-02 半自動で進む

操作のある手順は、人が自分で操作しても、「代わりにやる」を押しても、できたことを検知して次へ進む。どの方法で操作したか（ボタン、ショートカット、パレット）は問わない。読むだけの手順は「次へ」で進む。もどる・とばす・途中で終わることができる。後の手順に要る「Project を作る」「原稿を作る」はとばせない。
- 関連コード：`features/tutorial/shared/engine.ts`（`createTutorialEngine`）；`features/tutorial/shared/basics.ts`（`BASICS`）
- テスト：`features/tutorial/shared/tutorial.test.ts`；`test/tutorial-smoke.mjs`（`npm run smoke:tutorial`。2027-01-01 PASS）

### TUT-03 カードと枠

カードはフォーカスを奪わず、枠と重ならない隅へよける。ドラッグで動かした後は、その場所に留まる。名前や保存先を尋ねる窓が開いている間は枠を消す。カードのボタン（次へ・もどる・代わりにやる・終わる）はすべて命令を持つ。
- 関連コード：`features/tutorial/renderer/card.ts`（`createCard`）；`features/tutorial/renderer/ring.ts`（`createRing`、`findTarget`）；`features/tutorial/manifest.ts`（`TUTORIAL_COMMANDS`）
- テスト：`test/tutorial-smoke.mjs`（`npm run smoke:tutorial`。2027-01-01 PASS）（カードが枠を避けることとドラッグ）。NOT VERIFIED：フォーカスを奪わないこと、動かした場所に留まること、窓が開いている間は枠を消すこと（アプリで操作する）

### TUT-04 基礎の内容

Project を作る → 引用を集める（Capture の画面を画像で案内）→ 引用をさがす → 引用を置く → 見出しを付けてレベルを変える → 印刷ビューで見て PDF にする。最後に PDF のファイルができる。ボタンの呼び名は、表示中の画面のものを使う。
- 関連コード：`features/tutorial/shared/basics.ts`（`BASICS`）
- テスト：`features/tutorial/shared/tutorial.test.ts`（最後まで進んで PDF と引用ができる）；`test/tutorial-smoke.mjs`（`npm run smoke:tutorial`。2027-01-01 PASS）。NOT VERIFIED：ボタンの呼び名が画面のものと一致すること（3 画面で目視する）

### TUT-05 Capture の案内

スマホの 4 枚（本の登録、撮影、囲む、書き出し）と、PC の 2 枚（取り込み、承認）を順に見せる。画像は本物の Capture と Reviewer を撮ったもの。写っている本文のページは自作の見本で、本の紙面ではない。画像は押すと大きくなる。
- 関連コード：`features/tutorial/shared/basics.ts`（`BASICS`）；`features/tutorial/renderer/pictures.ts`（`PICTURES`）
- テスト：`features/tutorial/shared/tutorial.test.ts`（画像の説明文がある）；`test/tutorial-smoke.mjs`（`npm run smoke:tutorial`。2027-01-01 PASS）（画像の切り替えと拡大）。NOT VERIFIED：4 枚と 2 枚の順、画像が本物の画面で本の紙面を含まないこと（画像を人が見る）

### TUT-06 練習用の引用

「3 件を本棚に入れる」を押したときだけ、同梱の引用 3 件を今の Private Shelf に足す。足すだけで、同じ ID の記録があれば上書きしない。画面側は置き場所を送らず、答えにもパスを含めない。本棚が無いときは、理由を出して止まる。
- 関連コード：`features/tutorial/main/tutorial-main.ts`（`registerTutorialMain`）；`tutorial-seed.ts`（`materializeTutorialShelfSeed`）；`features/tutorial/shared/ipc-contract.ts`（`AddTutorialQuotesResult`）
- テスト：`features/tutorial/main/tutorial-main.test.ts`；`tutorial-seed.test.ts`（同じ ID の記録を上書きしないこと）。NOT VERIFIED：ボタンを押すまで足さないことの実機確認（アプリで操作する）

### TUT-07 書いたものを守る

チュートリアルが文字を書くのは、その回に作った練習の原稿だけ。別の文書が前にある間は進まず、「練習の原稿を開く」を出す。Project の名前が使われているときは「はじめてのレポート 2」のように別の名前にする。終わっても、作った Project と原稿は消さない。
- 関連コード：`features/tutorial/shared/engine.ts`（`createTutorialEngine`）；`features/tutorial/shared/basics.ts`（`practiceLine`、`practiceInsertion`）
- テスト：`features/tutorial/shared/tutorial.test.ts`；`test/tutorial-smoke.mjs`（`npm run smoke:tutorial`。2027-01-01 PASS）（2 回目の Project 名）

### TUT-08 うまくいかないとき

操作に失敗したときや、保存先の窓を閉じたときは、その手順に留まって理由を出す。もう一度押せる。
- 関連コード：`features/tutorial/shared/engine.ts`（`createTutorialEngine`）
- テスト：`features/tutorial/shared/tutorial.test.ts`（本棚が無い、PDF をやめた）；`test/tutorial-smoke.mjs`（`npm run smoke:tutorial`。2027-01-01 PASS）

## 制限

- 画面の形を切り替えるとページが読み直され、チュートリアルは終わる。途中からの再開はない。
- 枠は本体の窓の中だけに出る。natural で切り離した窓のボタンは囲めない（操作の検知と「代わりにやる」は効く）。
- シンプルには見出しのレベルを下げるボタンが無いので、その手順は「代わりにやる」で進める。

## 確かめ方

- 単体：`features/tutorial/**/*.test.ts`
- 通し：`npm run smoke:tutorial`（3 画面 × 自動・手動。空の状態から始めて、最後の PDF とディスク上の原稿・本棚まで見る）
