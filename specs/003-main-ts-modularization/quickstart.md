# Quickstart: 段ごとの確かめ方

## 準備（Windows、PowerShell）

- 最新の main から `refactor/main-ts-<段>` を作る。
- worktree を消さない。`node_modules` が作業クローンへのジャンクションのことがあり、削除が本体のファイルまで届いた事故がある。
- テストの前に、TEMP と TMP を長いパスにする。

```powershell
$env:TEMP = "$env:USERPROFILE\AppData\Local\Temp"; $env:TMP = $env:TEMP
npm ci
npm run build
```

## 変更の前と後に、同じものを走らせる

```powershell
cd apps/desktop
npm run typecheck
npx vitest run --config vitest.config.mts
```

smoke は、先に `npm run build` を 1 回だけ行い、`node test/<名前>-smoke.mjs` で走らせる。走った後に `docs/installer-readiness/screenshots` の画像が変わることがあるので、コミットの前に戻す。

| 段 | 走らせる smoke |
|---|---|
| M1 | `electron` `brand-progress` `first-run` `settings` `writing` `workspace` `project` `quotation` `repository` `shelf` `d5` `export` `g` `h` `workdesk-navigation-acceptance` `workdesk-persistence` `h5` |
| M2 | `electron` `brand-progress` `first-run` `writing` `exo-natural-titlebar` `exo-natural-window` |
| M3 | `explorer` `project` `repository` `h` `export` `export-electron-pdf` `mod-manager` `collector-wizard` `first-run` `document-history` |
| R1 | `first-run` `settings` `exo-natural` `exo-simple` `workbench-ui` |
| R2 | `repository` `workbench-ui` `writing` `exo-natural` |
| R3 | `explorer` `exo-natural-explorer` `h` `project` `workdesk-persistence` `tutorial` |
| R4 | `exo-natural-reach` `settings` `editor-table` `exo-combined` |
| M4・R5 | `shelf` `h5` `shelf-capture` `quote-insertion` `quote-correction` `library-index` |

変更前に失敗するものは、変更後も同じ失敗文であることを確かめ、PR に「前から失敗」と書く。

## コマンドが減っていないこと（画面側の段）

`exo/classic` と `exo/natural` の `scripts/build-access-map.mjs` で到達表を作り直し、`git diff` が空であることを見る。

## 実機で見ること（PO、各 PR の前に 3 分）

1. 起動して、前回の Project が開く。
2. 原稿に 1 行書き、そのまま閉じて開き直すと、書いた行が残っている。
3. natural、classic、simple の画面を切り替える。
4. その段で動かした役割を 1 つ使う（例：M3 なら PDF に書き出す）。

起動時間とメモリは、M3 と R4 の後に測る。同じ PC で前後 3 回ずつ起動し、中央値を比べる（SC-005）。
