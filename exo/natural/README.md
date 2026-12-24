# exo/natural

標準 exo「natural」（dockview ＋ Spectrum Web Components）。設計: `docs/design/exo-natural.md`。

- N1: dockview に原稿のパネル 1 枚（`exo.toolkit.mountEditor`）と、上の帯の仮の入力バー（押すとパレット）だけ。
- N2（今）: 全体を `sp-theme`（`system="spectrum-two"`、`lang="ja"`）で包む。`color` は `exo.theme` の scheme、`scale` は core が `<html data-exo-scale="medium|large">` に書く値を読む（natural は読むだけ）。橋渡しは `src/styles/bridge-spectrum.css`、Spectrum の部品の import は `src/spectrum.ts` の 1 か所（natural の起動時に遅延読み込み）。
- 実機確認: `cd apps/desktop && npm run smoke:exo-natural-theme`（4 テーマの写真が `docs/design/n2-screens/` に出る）。どの `--spectrum-*` が効くかを調べるときは `node test/exo-natural-theme-smoke.mjs --knockout`。
- 独立方針: `packages/exo-protocol`（と、できれば `packages/toolkit`）、`dockview-core`、`@spectrum-web-components/*` 以外を import しない。`apps/` を import しない。`window.maginalia`（preload の生の窓口）を使わない。`src/boundary.test.ts` が守る。
- dockview 同梱のテーマクラスは使わず、`.exo-natural-theme` 1 つに変数を書く（`src/styles/natural.css`。N2 で `--exo-*` と橋渡しに置き換える）。
- テスト: `cd apps/desktop && npx vitest run --config vitest.config.mts ../../exo/natural`。
- N6: メニューと「機能の一覧」パネルは `packages/toolkit/src/functions.ts` の表から作る。アイコンは `src/icons.ts`（部品の import は `src/icon-elements.ts`、2 つが揃っていることを `icons.test.ts` が見る）。英語のままのコマンド名は `packages/toolkit/src/words.ts` で言い換える。
- 「ファイル」パネル: `src/file-tree.ts` が描き、並び・キー・移動・命名は core のもの（`specs/natural-files.md`）。実機確認は `npm run smoke:exo-natural-explorer`。
- 到達マップ: `node exo/natural/scripts/build-access-map.mjs`（`docs/design/exo-natural-access-map.md` を作り直す）。実画面での確認は `cd apps/desktop && npm run smoke:exo-natural-reach`、起動とメモリの比較は `npm run smoke:exo-measure`。
