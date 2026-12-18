# exo/natural

標準 exo「natural」（dockview ＋ Spectrum Web Components）。設計: `docs/design/exo-natural.md`。

- N1（今）: dockview に原稿のパネル 1 枚（`exo.toolkit.mountEditor`）と、上の帯の仮の入力バー（押すとパレット）だけ。
- 独立方針: `packages/exo-protocol`（と、できれば `packages/toolkit`）、`dockview-core`、`@spectrum-web-components/*` 以外を import しない。`apps/` を import しない。`window.maginalia`（preload の生の窓口）を使わない。`src/boundary.test.ts` が守る。
- dockview 同梱のテーマクラスは使わず、`.exo-natural-theme` 1 つに変数を書く（`src/styles/natural.css`。N2 で `--exo-*` と橋渡しに置き換える）。
- テスト: `cd apps/desktop && npx vitest run --config vitest.config.mts ../../exo/natural`。
