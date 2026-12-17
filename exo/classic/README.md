# exo/classic

0.3.0 の Figma 刷新までの仮の標準画面（classic exo）の部品置き場。第1段は「機能一覧」で、コマンド registry から自動生成する（手書きのリストは持たない）。
独立方針: `apps/desktop` を import しない。registry は構造的な型（`FunctionIndexSource`）で受け取り、実体との結線は呼び出し側が行う。
置き場所: リポジトリ直下 `exo/classic/`。テストは `cd apps/desktop && npx vitest run --config vitest.config.mts ../../exo` で実行する。
`src/boundary.test.ts` が `apps/` への import 混入を検査する。
