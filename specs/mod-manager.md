# MOD ローダーと MOD 管理（mod-manager）

- 機能の略称：MOD（要件 ID の接頭辞）
- 追加バージョン：v0.2.17
- 計画：PO 指示 2026-12-08「孫引き、詩歌は MOD で対応（延期）。自動補完だけやって。あと MOD ローダーと mod 管理システムを作って」。D.5 の Mod 境界（`mod-host.ts`・`mod-bootstrap.ts`、utility process で MOD を動かし、宣言的な contribution だけを受け取る）を土台に、管理と拡張点を足す。MAGINALIA_IDE `plan/31` に 0.2.17 の行は無い（0.2.9 以降は仮番号。plan への書き戻しは PC で）。
- 実装ブランチ：`claude/project-thread-kql3bv`（PR #167 の上に積む）
- 範囲外：孫引き・詩歌そのもの（PO 2026-12-08：MOD として後で作る）。MOD の配布元・自動更新・署名、MOD の設定画面、UI の作り込み（PO 方針：最後に刷新。今はパレットから操作できればよい）。

## 決定事項

| 項目 | 決定 | 日付 |
| --- | --- | --- |
| D-MOD-01 安全対策 | MOD は別の処理（Electron の utility process）で動くが、ユーザーの権限でファイルやネットに触れられる。導入時に警告と宣言された権限を出して「導入する」を押させる。本文の読み書きと書き出しの整形は、マニフェストの `permissions` に宣言した MOD にだけ許す（宣言の無い要求は本体が断る）。 | 2026-12-08（PO 決定：決定カードで「導入時の警告＋権限の宣言」） |
| D-MOD-02 置き場所 | 導入した MOD は `userData/mods/<MOD の id>/`（D.5 のまま、全体で 1 か所。Project の中は探さない）。有効・無効は `userData/mods-state.json`、MOD ごとの保存は `userData/mod-data/<id>.json`（MOD のフォルダの外、1 MB まで）。 | 2026-12-08（エージェント案） |
| D-MOD-03 削除 | MOD のフォルダを OS のごみ箱へ移す（戻せる）。`mod-data` の保存は残す。同じ id を導入し直すと古い方をごみ箱へ移して入れ替える。 | 2026-12-08（エージェント案） |
| D-MOD-04 整形フック | 2 つの段階だけ：`export.quote`（書き出す引用ごとに、本文と出典の表記を変えられる。表記の自動補完の後）と `export.document`（書き出す Markdown 全体、書き込む直前）。失敗・3 秒の時間切れ・不正な戻り値は飛ばして元の形で書き出し、完了の表示に件数を出す。原稿は変えない。 | 2026-12-08（エージェント案） |
| D-MOD-05 API の版 | `apiVersion` は 1 のまま（追加だけで互換）。マニフェストに任意の `description` と `permissions` を足した。 | 2026-12-08（エージェント案） |

## 要件

### MOD-01 有効・無効
- 受け入れ条件：MOD を無効にすると、その MOD の処理を起動しない（コマンド・メニュー・フックが消える）。一覧には「無効」と出る。状態は `userData/mods-state.json` に保存され、再起動しても保たれる。ファイルが壊れていたら、どの MOD も起動せずにその旨を出す（黙って全部を有効にしない）。
- 関連コード：`features/mod-manager/main/mod-manager-main.ts`（`createModStateStore`、`MOD_STATE_FILE`）、`mod-host.ts`（`ModHost`）
- テスト：`mod-host.management.test.ts`、`features/mod-manager/main/mod-manager-main.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）。NOT VERIFIED：メニューが消えること（再起動後も無効のままでコマンドが消えることは smoke で PASS）

### MOD-02 フォルダから導入
- 受け入れ条件：パレット「MOD を導入する（フォルダから）…」でフォルダを選ぶ。`maginalia.mod.json` と `main` のファイルを確かめ、D-MOD-01 の警告に「導入する」と答えたときだけ `userData/mods/<id>/` に写す。リンク・特殊なファイル・2,000 個または 64 MB を超えるものは断る。`.git` は写さない。やめたときは何も書かない。
- 関連コード：`features/mod-manager/main/mod-manager-main.ts`（`createModManagerHandlers`、`describeInstallConfirmation`）、`features/mod-manager/main/mod-package.ts`（`stageFolder`、`MAX_PACKAGE_FILES`、`MAX_PACKAGE_BYTES`）
- テスト：`features/mod-manager/main/mod-manager-main.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）。NOT VERIFIED：2,000 個・64 MB の上限を超える導入が断られること（上限を超えるフォルダで試す）

### MOD-03 ZIP から導入
- 受け入れ条件：パレット「MOD を導入する（ZIP から）…」。マニフェストは ZIP の直下か、1 つのフォルダの中。外を指すパス（`..`・絶対パス・ドライブ名・`\`）が 1 つでもあれば何も書かずに断る。壊れた ZIP、マニフェストや `main` が無いときは理由を出す。
- 関連コード：`features/mod-manager/main/mod-package.ts`（`stageZip`、`safePackagePath`）、`features/mod-manager/main/mod-manager-main.ts`（`createModManagerHandlers`）
- テスト：`features/mod-manager/main/mod-manager-main.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）

### MOD-04 削除
- 受け入れ条件：一覧の「削除…」またはパレット「MOD を削除する…」で MOD を選び、確認に答えるとフォルダをごみ箱へ移す（D-MOD-03）。無効の記録も消す。
- 関連コード：`features/mod-manager/main/mod-manager-main.ts`（`createModManagerHandlers`）、`features/mod-manager/renderer/register.ts`（`registerModManager`）
- テスト：`features/mod-manager/main/mod-manager-main.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）。NOT VERIFIED：実物のごみ箱へ移ること（Windows の実機で削除する）

### MOD-05 一覧（パレットから）
- 受け入れ条件：パレット「MOD の一覧と管理…」で、名前・版・状態（有効・無効・エラー）・id・権限（日本語）・説明・エラーの理由を出し、有効・無効と削除ができる。「MOD を有効・無効にする…」は MOD を選ぶだけで切り替える。パレットは「もっど」「導入」「有効」などの日本語でも見つかる。
- 関連コード：`features/mod-manager/renderer/register.ts`（`registerModManager`）、`features/mod-manager/manifest.ts`、`features/mod-manager/shared/mod-contract.ts`（`MOD_PERMISSION_LABELS`）
- テスト：`features/mod-manager/boundary.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）。NOT VERIFIED：一覧の画面に出る項目と、一覧からの有効・無効と削除（アプリで操作する）

### MOD-09 フォルダーを開く・読み込み直す（2026-12-29 にコードから書き起こした）
- 受け入れ条件：「MOD のフォルダーを開く」は、MOD を置く場所を OS のファイルの画面で開く。「MOD を読み込み直す」は、フォルダーの今の中身で読み直し、無くなった MOD のコマンドを外す。原稿と書きかけは変わらない。
- 関連コード：`renderer/mod-controller.ts`（`openFolder`、`reload`）、`mod-host.ts`（`reloadMods`）、`renderer/main.ts`（`openFolder`）
- テスト：`renderer/mod-controller.test.ts`、`mod-host.test.ts`。NOT VERIFIED：OS のファイルの画面が開くこと、原稿と書きかけが変わらないことの実機確認（アプリで実行する）

### MOD-06 権限
- 受け入れ条件：マニフェストの `permissions` は `editor.read`（本文と選択範囲を読む）・`editor.write`（選択範囲を置き換える、1 回の取り消しで戻る）・`export.transform`（整形フック）だけ。宣言の無い本文の読み書きは本体が断り、宣言の無いフックを登録した MOD は起動に失敗する。
- 関連コード：`features/mod-manager/shared/mod-contract.ts`（`MOD_PERMISSIONS`、`CAPABILITY_PERMISSION`）、`mod-host.ts`（`modHasPermission`、`parseModManifest`）
- テスト：`mod-host.management.test.ts`、`renderer/mod-controller.capabilities.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）

### MOD-07 整形フック（孫引き・詩歌の MOD のための拡張点）
- 受け入れ条件：D-MOD-04 のとおり。`export.quote` は引用ごとに順番・段落か文中か・表示する本文（抜粋は（中略）を含む）・表記の自動補完が決めた出典の表記・書誌（著者・題・出版社・年・ページ）を受け取り、`{ quotes: [{ index, text?, provenance? }] }` で変えたい引用だけ返す。複数の MOD は order・MOD の id の順に重ねる。Markdown・PDF・Word のどれでも同じ。
- 関連コード：`mod-host.ts`（`ModHost`）、`features/mod-manager/shared/mod-contract.ts`（`validateTransformOutput`）、`renderer/export-renderer.ts`（`planExportQuoteHookItems`）、`renderer/export-controller.ts`（`transformQuotes`、`transformDocument`）
- テスト：`renderer/export-renderer.test.ts`、`renderer/export-controller.test.ts`、`mod-host.management.test.ts`、`features/mod-manager/boundary.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）。NOT VERIFIED：PDF と Word の実物で同じになること（見本 MOD を入れて書き出す）

### MOD-08 MOD API の追加
- 受け入れ条件：`activate(api)` の `api` に `editor.getSelection / getDocumentText / replaceSelection`、`ui.pick / input / notify`（本体が描くダイアログ。答えだけが MOD に戻る）、`storage.get / set`（D-MOD-02）、`registerTransform`、`manifest` を足す。MOD のコマンドは人の答えを待てるよう 10 分まで待つ。見本は `mods/dev.maginalia.example-hooks/`。
- 関連コード：`mod-bootstrap.ts`（`installModBootstrap`、`ModContributionApi`）、`renderer/mod-controller.ts`（`handleCapability`）
- テスト：`renderer/mod-controller.capabilities.test.ts`、`mod-host.management.test.ts`、`test/mod-manager-smoke.mjs`（`npm run smoke:mod-manager`。2027-01-01 PASS）。NOT VERIFIED：`ui.pick` などの画面と、10 分まで待つこと、見本 MOD が utility process で動くこと（smoke は 2027-01-01 に PASS したが、これらは確かめていない）

## MOD の作り方（要点）

```json
{
  "id": "dev.example.poetry",
  "name": "詩歌",
  "version": "0.1.0",
  "apiVersion": 1,
  "main": "index.js",
  "description": "引用の改行と「/」を切り替える",
  "permissions": ["editor.read", "editor.write", "export.transform"]
}
```

```js
export function activate(api) {
  api.registerCommand({ id: "dev.example.poetry.toggle", title: "改行と「/」を切り替える" }, async () => {
    const selection = await api.editor.getSelection();
    return api.editor.replaceSelection(selection.text.includes("\n") ? selection.text.replaceAll("\n", " / ") : selection.text.replaceAll(" / ", "\n"));
  });
  api.registerTransform({ id: "dev.example.poetry.export", stage: "export.quote" }, (input) => ({
    quotes: input.quotes.filter((q) => q.display === "inline").map((q) => ({ index: q.index, text: q.text.replaceAll("\n", " / ") }))
  }));
}
```

`package.json` に `"type": "module"` を置く。フォルダか ZIP にして「MOD を導入する」から入れる。

## 要確認

1. 解決：D-MOD-01 は PO が 2026-12-08 に「導入時の警告＋権限の宣言」を選んだ（実装どおり）。
2. Windows 実機（ごみ箱・ZIP の日本語ファイル名・utility process）は未確認。実機ノート `docs/handoff/0.2.17-human-notes.ipynb`。
3. MAGINALIA_IDE `plan/31` への 0.2.17 の行の追加（0.2.16 と合わせて PC で）。
