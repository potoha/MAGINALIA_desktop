# 保管場所と保存した版

- 機能の略称：VER
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：文書ごとの自動の履歴は DHI、GitHub へのバックアップは SYNC。

## 要件

### VER-01 保管場所を作る・開く・使う
- 受け入れ条件：作るか開くかしたあと、「開いた保管場所を使う」で切り替わる。切り替えに失敗したら、そのことを出し、今の原稿と本棚には触れない。選ぶ窓でやめたときは、前の状態と版の一覧に戻る。作業中にもう一度押しても、2 つ目は始まらない。
- 関連コード：`renderer/repository-controller.ts`（`RepositoryController`、`activateRepository`）、`repository-service.ts`（`createForOwner`、`openForOwner`）
- テスト：`renderer/repository-controller.test.ts`、`repository-ipc.test.ts`

### VER-02 版を残す
- 受け入れ条件：使っている保管場所の今の状態を、1 つの版として残す。Project で保存していない変更があるときは残さず、理由を出す（本棚には関係しない）。一覧は新しい順に出る。
- 関連コード：`repository-service.ts`、`repository-local-history.ts`（`createHistorySnapshot`）
- テスト：`renderer/repository-controller.test.ts`、`repository-local-history.test.ts`、`repository-local-history.list.test.ts`、`repository-local-history.snapshot.test.ts`

### VER-03 版の写しを開く
- 受け入れ条件：選んだ版を、別の場所に写しとして作って開く。元の保管場所は変えない。やめたときは選んだ版がそのまま残り、もう一度試せる。Project の写しは、書きかけを守ってから開く。
- 関連コード：`repository-service.ts`（`openHistoryCopyForOwner`）、`repository-local-history.ts`（`materializeHistoryCommit`）、`renderer/repository-controller.ts`（`openHistoryCopy`）
- テスト：`renderer/repository-controller.test.ts`、`repository-local-history.materialize.test.ts`、`test/repository-smoke.mjs`

## 要確認
- コンテナ（root 権限）では `repository-service.copy.test.ts` の 1 件が以前から通らない。Windows では未測定。
