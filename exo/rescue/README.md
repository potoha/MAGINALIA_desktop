# exo/rescue

非常用の画面。コマンドパレットと原稿だけ。`docs/design/ui-exo-layers.md` §8。

- 出る条件: 選んだ exo の起動失敗、exo protocol の版が合わない、起動中に Ctrl+Shift+Alt+R。core が `root.dataset.exoRescueReason`（`failed` / `version` / `key`）を付けて呼ぶ。
- ここから「画面の形を切り替える…」（`exo.switch`）と「MOD 管理を開く」（`maginalia.mods.manage`）が開ける。
- UI ライブラリは使わない。`packages/exo-protocol` 以外を import しない（`src/boundary.test.ts`）。
- テスト: `cd apps/desktop && npx vitest run --config vitest.config.mts ../../exo/rescue`。
