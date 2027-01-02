# Research: main.ts の分割

## R1. 分け方

- **Decision**: 役割ごとに `create…` か `register…` の関数にし、必要なものを引数で渡す。変わる値（今の窓、今の Project など）は `() => 値` の形で渡す。
- **Rationale**: `features/*/main/*-main.ts` と同じ形で、読む人が新しく覚えることが無い。
- **Alternatives considered**: 全部を入れた 1 つの入れ物を渡す案は、何が何を使うか見えなくなるので採らない。クラスや DI の部品は、今の規模では要らない。

## R2. 最初の段（smoke の配線）を試した結果（2027-01-02、Linux、main `babacf1`）

- **Decision**: 本体側は smoke の配線から始める。
- **結果**: 本体側は 3,244 → 2,392 行。新しいファイルは `smoke/smoke-modes.ts` 83 行、`smoke/smoke-runner.ts` 358 行。13 組あった同じ形の処理を 1 つにしたので、合計でも約 400 行減った。
- 型検査は成功。全テストは前 3,366 件成功、後 3,391 件成功（足した 25 件を含む）、失敗 0。
- smoke 17 本のうち 14 本は前も後も成功。`g`、`h5`、`workdesk-navigation-acceptance` の 3 本は、変更前からこの環境では失敗する。`g` と `h5` は変更の前後で同じ失敗文、`workdesk-navigation-acceptance` はどちらもアプリの起動前に終わる。この 3 本は Windows で確かめる（NOT VERIFIED）。
- 差分は `main-ts-m1.patch` として PO に渡す。Windows では未確認。

## R3. 登録と解除

- **Decision**: 本体側の登録の窓口（`mainWindowIpc`）が登録したチャンネルを覚え、終了時にまとめて解除する。
- **Rationale**: 今は登録と解除の 2 つの一覧を手で合わせている。
- **注意**: `ipcMain` に直接登録するもの（レビュワー用の 3 つ、各機能）は、送り主の検査が別なので窓口に混ぜない。

## R4. `main.ts` の文字を読むテスト

- **Decision**: 25 ファイルのうち、動かす場所を見ているものだけを、その段で直す。「登録は 1 回」を確かめるものは、登録が `main.ts` に残るのでそのまま。
- 動かす段と主なテスト：
  - M3：`lazy-modules.test.ts`（PDF 用の窓）
  - R1：`tutorial-sample.test.ts`、`features/settings-panel/renderer/host/settings-tab-host.test.ts`（画面の HTML）、`renderer/shelf-refresh-feedback.test.ts`（HTML の部分）
  - R3：`renderer/command-surface-dispatch.test.ts`（Research Table の部分）
  - R4：`renderer/markdown-table-commands.test.ts`、`features/settings-panel/boundary.test.ts`（閉じるコマンド）
  - M4・R5：`configured-private-shelf.test.ts`、`private-shelf-change.test.ts`、`private-shelf-settings-ipc.test.ts`、`features/settings-panel/boundary.test.ts`（レビュワーの退避）、`features/quote-insertion/quote-insertion-commands.test.ts`、`renderer/shelf-refresh-feedback.test.ts`、`renderer/command-surface-dispatch.test.ts`（本棚の部分）

## R5. 順番に意味がある所（動かしても保つ）

- 本体側：E2E の隔離の確認 → アプリの身元の設定 → 二重起動の確認 → サービスを作る。この 3 つは `main.ts` の先頭に残す。
- 本体側：メニュー → 通信の登録 → MOD の起動 → 窓を開く。終了は、保存 → 履歴 → バックアップ → レビュワーの停止。
- 画面側：救済キーの受け取りは、重い初期化より前。設定パネルの登録は、全体のキー操作の登録より前。
- 画面側：コマンドの登録順は、画面に並ぶ順に出ることがある。呼び出す位置を変えない。

## R6. 並行する作業

- `specs/004-integrated-review` と `specs/005-quote-library` は、新しいコードを `features/quote-review` と `features/quote-library` に置き、2 つの `main.ts` には登録だけを足す（2027-01-02 に担当と確認）。
- 004 と 005 が触る `renderer/service-views.ts`、`packages/exo-protocol`、`exo/natural` の `dock.ts`・`chrome.ts`・`windows`、`features/library-index` は、この作業では変えない。

## R7. 計画書との整合（2027-01-02 に `MAGINALIA_IDE/plan` を語句で検索して確認）

- `31_V0_2_X_RELEASE_SEQUENCE.md`：「新機能は独立モジュールとして作り、`main.ts` には登録の 1 行だけを足す」。この仕様と同じ方針。
- `10_MAINTENANCE_AND_EXTENSION.md`、`14_RISK_REGISTER.md`（R016）、`23_POST_MVP_IMPLEMENTATION_ROADMAP.md`：大きすぎるリファクタを避け、関係のない部分を 2 つ以上含むなら分ける。1 段 = 1 PR とし、どの段でも止められるようにして守る。
- 矛盾する記述は、検索した範囲では見つからなかった。
