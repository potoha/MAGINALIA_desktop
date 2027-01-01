# natural の「ファイル」パネル

- 機能の略称：NFL
- 対象：画面の形「natural」。classic の「Explorer」（PR #173、Windows 実機で確認済み）と同じことができるようにする。
- もと：PO「natural で同様に動くようにしてね」（2026-12-25）
- 仕組み：行の並び、キーの意味、移してよいか、名前の決まり、覚えておく場所は core のもの（`renderer/explorer-tree-model.ts` と `renderer/main.ts`）を classic と共用する。natural は `exo/natural/src/file-tree.ts` で描き、コマンドを実行するだけ。「シンプル」の画面は変えない。

## 要件

### NFL-01 一覧
- 受け入れ条件：フォルダーが先、名前は数の順（第2章が第10章より前）。押すとフォルダーがその場で開き、たためる。ふだんは文書・画像・フォルダーだけで、「すべてのファイルを表示」でほかのファイルも出る。隠しファイルはどちらでも出ない。開いたフォルダーと「すべて表示」は覚えていて、classic と共通。選んでいる行には色、編集中の文書は太字。
- 関連コード：`renderer/explorer-tree-model.ts`（`buildExplorerRows`、`compareExplorerEntries`、`isExplorerEntryVisible`）、`exo/natural/src/file-tree.ts`（`createFileTree`）、`renderer/main.ts`（`setExplorerShowAll`）
- テスト：`renderer/explorer-tree-model.test.ts`、`renderer/exo-ui-state.test.ts`、`test/exo-natural-explorer-smoke.mjs`（今回は未実行）。NOT VERIFIED：開いたフォルダーと「すべて表示」を覚えていて classic と共通なこと、選んでいる行の色と太字（アプリで再読み込みして目で見る）

### NFL-02 Research Table への戻り
- 受け入れ条件：Project の中では、パネルのいちばん上に「‹ Research Table の名前 › Project の名前」が出て、押すと戻る。Research Table では戻るボタンが無く、「Project」と「ファイル」の見出しをそれぞれたためる（たたんだことも覚える）。
- 関連コード：`renderer/exo-ui-state.ts`（`panelContent`）、`exo/natural/src/file-tree.ts`（`createFileTree`）、`renderer/main.ts`（`toggleExplorerSection`）
- テスト：`renderer/exo-ui-state.test.ts`、`test/exo-natural-explorer-smoke.mjs`（今回は未実行）。NOT VERIFIED：戻るボタンを押して戻ることと、たたんだことを覚えること（アプリで操作する）

### NFL-03 キー
- 受け入れ条件：↑↓・Home・End で行を移り、→ で開く・中へ、← でたたむ・親へ。Enter で開く。F2 で名前の変更、Delete でごみ箱、メニューキー（Shift+F10）で操作の一覧。Tab で入るのは 1 行だけ。描き直しのあともフォーカスは一覧に残る。
- 関連コード：`renderer/explorer-tree-model.ts`（`explorerKeyAction`、`EXPLORER_KEYS`）、`exo/natural/src/file-tree.ts`（`createFileTree`）、`renderer/main.ts`（`selectExplorerEntry`、`focusSelectedExplorerRow`）
- テスト：`renderer/explorer-tree-model.test.ts`、`test/exo-natural-explorer-smoke.mjs`（今回は未実行）。NOT VERIFIED：Enter で開く、Shift+F10 のメニュー、Tab で入る行が 1 つ、描き直し後のフォーカス（キーボードで操作する）

### NFL-04 名前
- 受け入れ条件：パネルのボタン・右クリック・F2 から始めた「新しいフォルダー」と「名前を変更」は、一覧の中で入力する。名前の変更は拡張子を除いて選ばれている。Enter と、ほかの所を押したときに決まり、Esc でやめる。変換中の Enter では決まらない。入力中に一覧は描き直されない。メニューバーやコマンドパレットから始めたときは、パネルが見えていないことがあるので小窓で聞く。開いているタブは新しい名前に付いていき、前の名前へのリンクが残る文書の数を状態バーで知らせる。
- 関連コード：`exo/natural/src/file-tree.ts`（`createFileTree`）、`renderer/exo-ui-state.ts`（`panelContent`）、`renderer/main.ts`（`finishExplorerNaming`、`createExplorerNameInput`、`refreshExplorer`、`moveExplorerEntry`）
- テスト：`renderer/exo-ui-state.test.ts`、`test/exo-natural-explorer-smoke.mjs`（今回は未実行）。NOT VERIFIED：変換中の Enter で決まらないこと（Windows の日本語 IME で確かめる）、一覧の中の入力の操作一式（smoke を実行する）

窓に戻ったとき、一覧を読み直す（ごみ箱から戻したフォルダーなど、アプリの外の変化が出る。名前の入力中は読み直さない。2026-12-28）。

### NFL-05 ドラッグ
- 受け入れ条件：行をフォルダーへ落とすとその中へ、フォルダー以外の所へ落とすといちばん上の階層へ移る。落とせるフォルダーには点線が付く。フォルダーを自分の中へは移せない。文書を原稿へ落とすと同期ブロックになり、ファイルは動かない。
- 関連コード：`exo/natural/src/file-tree.ts`（`createFileTree`）、`renderer/explorer-tree-model.ts`（`canMoveExplorerEntry`）、`renderer/main.ts`（`bindExplorerDropTarget`、`startExplorerDrag`）
- テスト：`renderer/explorer-tree-model.test.ts`、`test/exo-natural-explorer-smoke.mjs`（今回は未実行）。NOT VERIFIED：実際のドラッグと点線、原稿へ落とすと同期ブロックになること（smoke を実行するか、マウスで操作する）

### NFL-06 右クリックとごみ箱
- 受け入れ条件：開く、同期ブロックとして挿入、新しいメモ、新しいフォルダー、名前を変更、ごみ箱へ移動（フォルダーとほかのファイルには、はじめの 2 つが無い）。ごみ箱へ移す前に、元に戻せることを添えて聞く。パネルを別のウィンドウにしているときは、そのウィンドウで聞く。

- 関連コード：`renderer/exo-ui-state.ts`（`panelContent`）、`renderer/main.ts`（`deleteSelectedExplorerEntry`、`confirmInPage`）
- テスト：`renderer/exo-ui-state.test.ts`、`test/exo-natural-explorer-smoke.mjs`（今回は未実行）。NOT VERIFIED：ごみ箱へ移す前の確認と、別ウィンドウではそのウィンドウで聞くこと、ごみ箱から戻せること（Windows の実機で操作する）

## 要確認
- 実機（Windows・日本語 IME・ごみ箱から元に戻す）は未確認。
- 新しい本文・メモの題名は、これまでどおり小窓で聞く。
