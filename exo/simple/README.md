# exo/simple

文書をえらぶ → 書く → 仕上がりを見る → 提出する、の順に進む、道具の少ない画面。設計と、ほかの案との比較: `docs/design/exo-simple.md`。

- `src/steps.ts`: 段の一覧と、core の変化（文書が開いた・閉じた・表示が変わった）にどの段で応えるか。DOM に触れない。
- `src/panel-view.ts`: core のパネル（ファイル・本棚など）を 1 本の一覧として描く。検索欄は作り直さないので、変換中の文字が切れない。
- `src/functions-page.ts`: 「すべての機能」。置き場所の表と日本語の名前は `packages/toolkit`。
- import してよいのは `packages/exo-protocol` と `packages/toolkit` だけ（`src/boundary.test.ts`）。UI ライブラリは使わない。
- 選ばれたときだけ読み込む（`apps/desktop/src/renderer/main.ts` の動的 import）。
- テスト: `cd apps/desktop && npx vitest run --config vitest.config.mts ../../exo/simple`。実画面: `npm run smoke:exo-simple`。
