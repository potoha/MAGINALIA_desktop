# @maginalia/exo-protocol

exo（画面）が core に触れる唯一の約束。型と版番号だけを持ち、DOM も Electron も import しない。
設計: `docs/design/ui-exo-layers.md` §4、`docs/design/exo-natural.md` §3。

- `EXO_PROTOCOL_VERSION`: 「大.小」。足すだけの変更は小を上げ、壊す変更は大を上げる。
- `ExoProtocol`: 窓口 `commands`・`state`・`slots`・`toolkit`・`storage`・`theme`・`windows`。
- `ExoModule.activate(exo, root)`: exo の入口。
- 1.2: `storage` にファイルの読み書き（`scope: "project" | "app"`、場所は core が決める）、開いている Project の不透明な ID、利用者が選ぶファイルへの書き出し・読み込みを、`toolkit` に設定パネルの区分（`addSettingsSection`）を足した。
- 1.3: `windows` を実装し、`onDidChangeBounds`・`adopt`・`setTitleBar`（色と、帯に合わせる高さ `height`）を足した。`toolkit` に `setServiceViewPresenter` を足し、`ExoServiceViewId` を `reviewer`・`export`・`settings`・`mods` に広げた。`windows` を持たない host は `supported: false` を返す。
- 1.4: パネルの行に `menu`（右クリックの操作）と `select`（開かずに選ぶ操作）、`ExoUiSnapshot` に `notice`（core が画面に出したい知らせ）を足した。どれも省ける。
- 1.5: `ExoUiSnapshot` に `manuscriptCountParts`（文字数・原稿用紙・ページ数・プロジェクトの、押せる部品）を足した。省ける。数えるのは core で、exo は描くだけ。
- 1.6: ファイルの一覧を木として描くための情報（`ExoPanelContent.tree`、行の `file`・`section`）、一覧の中で名前を入力する仕組み（`ExoAction.asksName`、`ExoFileTree.naming`）、行のドラッグ（`ExoUiState.fileDrag`）を足した。描かない exo は無視してよい（`rows` はいつも全部入り）。
- 1.7: `ExoPanelContent` に `fields`（パネルに並べる設定の入力欄。`ExoPanelField`）を足した。省ける。値を変えるときは `action` に `args.value` を足して実行する。

exo は `packages/exo-protocol`（と `packages/toolkit`）以外の自前コードを import しない。各 exo の `boundary.test.ts` が守る。
