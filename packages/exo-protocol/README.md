# @maginalia/exo-protocol

exo（画面）が core に触れる唯一の約束。型と版番号だけを持ち、DOM も Electron も import しない。
設計: `docs/design/ui-exo-layers.md` §4、`docs/design/exo-natural.md` §3。

- `EXO_PROTOCOL_VERSION`: 「大.小」。足すだけの変更は小を上げ、壊す変更は大を上げる。
- `ExoProtocol`: 窓口 `commands`・`state`・`slots`・`toolkit`・`storage`・`theme`・`windows`。
- `ExoModule.activate(exo, root)`: exo の入口。
- 1.2: `storage` にファイルの読み書き（`scope: "project" | "app"`、場所は core が決める）、開いている Project の不透明な ID、利用者が選ぶファイルへの書き出し・読み込みを、`toolkit` に設定パネルの区分（`addSettingsSection`）を足した。
- `windows` は N5 で中身を作る。それまでは `supported: false` を返す仮の実装でよい。

exo は `packages/exo-protocol`（と `packages/toolkit`）以外の自前コードを import しない。各 exo の `boundary.test.ts` が守る。
