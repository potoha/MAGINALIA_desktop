# コードレビューの手引き：Git/GitHub バックアップ・細かい履歴（PR #162）

対象：[PR #162](https://github.com/potoha/MAGINALIA_desktop/pull/162)（ドラフト、ブランチ `claude/project-thread-z3icik`、HEAD `f6001e1`、base は #153 のブランチ `feat/sync-01-state-and-remotes`）。
要件の正本：issue #65（SYNC-01〜32、F1〜F22、SEC-01〜10）、#64（細かい履歴）。実装側の仕様：`specs/git-sync.md`、`specs/autosave-history.md`。
差分の規模：42 ファイル、約 7,100 行（テストを含む）。#153（S1+S2）は別 PR なので、この PR の差分は S3 以降だけです。

> D032（Git/GitHub の本番連携は凍結）は、PO が 2026-12-07 に再開を決めました（過去に GitHub へ空のリポジトリを大量に作って失敗したため凍結していた）。`AGENTS.md` の「Git/GitHub freeze」の記述はまだ更新していません。マージ前に更新が必要です（レビューの対象外ですが、食い違いに注意してください）。

## 1. まず知っておくこと
- **実 GitHub にはつないでいません。** テストはすべて `apps/desktop/test/fake-git-host.mjs`（127.0.0.1 で `git http-backend` を包み、GitHub API の一部を模擬）に向けています。`OAUTH_CLIENT_ID` は空で、OAuth App の登録（人の作業）が済むまで、パッケージ版は接続できません。
- 未検証：実 GitHub の device flow、HTTPS 認証の形式（`x-access-token`、A9）、Windows 実機。
- 利用者向けの語彙（plan 21）：画面には git・push・pull・commit・branch・token・repository を出さない（接続の最初の画面だけ GitHub と書く）。

## 2. 読む順番（おすすめ）
| 順 | ファイル | 見どころ |
|---|---|---|
| 1 | `specs/git-sync.md` | 要件ごとの「受け入れ条件・関連コード・テスト・状態」と「要確認」。ここを地図にする |
| 2 | `sync/sync-decision.ts`、`sync/sync-state.ts` | 判定表と表示状態（純ロジック。#153 の範囲だが、ここが他の前提） |
| 3 | `sync/credential-store.ts`、`sync/sync-redaction.ts` | トークンの保管と、ログ・エラーの秘匿化 |
| 4 | `sync/device-flow.ts`、`sync/sync-auth.ts`、`sync/hosting-endpoints.ts`、`sync/hosting-provider.ts` | 認証と通信先の許可リスト |
| 5 | `sync/git-transport.ts`、`sync/sync-repository.ts`、`repository-local-history.ts`（差分部分） | 実際の fetch / push / fast-forward と、ローカル History の変更 |
| 6 | `sync/sync-setup.ts`、`sync/sync-data-boundary.ts`、`sync/sync-orchestrator.ts`、`sync/sync-scheduler.ts` | 保存先の作成、送ってよいものの境界、Sync の本体、トリガー |
| 7 | `sync/sync-restore.ts` | 復元 |
| 8 | `features/backup-sync/`、`main.ts`、`preload-api.ts` | IPC、画面、配線 |
| 9 | `features/autosave-history/`、`repository-local-history.ts`（`createAutosaveCheckpoint` 以降） | 細かい履歴 |
| 10 | `test/backup-sync-electron-probe.mjs`、`test/fake-git-host.mjs` | 実 Electron の通し確認とテスト用サーバー |

## 3. 特に見てほしいこと（重要度順）
### A. 資格情報（SEC-01〜05、F12・F21）
- トークンは `safeStorage` で暗号化し `userData` に置く。使えない環境では**保存しない**（平文のフォールバックが無いこと）。
- トークンを扱うのは main プロセスだけ。renderer に渡るのは、状態の列挙値・固定の日本語文・確認コード・アカウント名だけ（`features/backup-sync/shared/ipc-contract.ts`、`preload-api.ts`）。
- git の認証は `onAuth` で渡し、URL に埋め込まない。`.git/config` に URL・認証が残らない（`git-transport.test.ts` と probe が確認）。
- ログ・エラー文の入口で秘匿化する（`sync-redaction.ts`）。例外の生文字列は UI に出さず、`SyncFailure` のコードだけ持つ。

### B. 送ってよいものの境界（SYNC-29〜31、SEC-09）
- `.gitignore` だけに頼らず、push 前に独立して検査する（`sync-data-boundary.ts` の `isExcludedPath`、`scanOutgoing`）。
- **書架：記録のテキスト（json/yaml/md など）だけ。** それ以外（画像・PDF・音声・Office など）は除外扱い。未知のファイルが履歴にあると送らず「確認が必要」。PO の指定は「データベースのみ、画像を含める場合は取得元 URL を持つ」で、取得元 URL からの取り直しは未実装。
- **Workdesk：`projects/` を送らない。** 自分の `.git` を持つ子プロジェクトは、既存の `historyExcludedChildDirectories`（検証付き）で走査から外す（`SyncDeps.historyOptions`、`main.ts`）。
- プロジェクト：`assets/` を送らない。
- 初回の送信の前に、履歴全体を検査する（過去に原本が入っていれば、リポジトリを作る前に止まる。F20）。

### C. 破壊的な操作が無いこと（SYNC-25〜28、SEC-08、SEC-10）
- push の refspec は `refs/heads/main:refs/heads/main` 固定、force の経路が無い。push が拒否されたら再 fetch して再判定する（force にしない）。
- diverged では何も変えない。fast-forward は作業ツリーに未保存の変更や上書きがあれば何もしない。
- fetch の refspec は仮想 fs でメモリ上だけで渡し、`.git/config` に書かない（`virtualRefspecFs`）。
- リポジトリの作成は `setupBackupDestination`（利用者の「作成」操作）だけ。自動の同期は作らない。同名が既にあれば作らず「再対応の候補」を返す。作成時と各 push 前に `private: true` を確認する。
- **背景のトリガー（idle・定期・終了時）は fast-forward しない**（開いている文書の下でファイルを書き換えないため）。明示・project-open・起動時だけ。

### D. ローカル History への変更（`repository-local-history.ts`）
- `assertGitState` が許す ref を、`refs/remotes/origin/main` と `refs/maginalia/autosave` の2本だけ追加した。他の ref は従来どおり拒否（テストあり）。
- `withLocalHistoryOperation`：Sync・スナップショット・細かい履歴が同じキューとロック（`.git/maginalia-operation.lock`）で直列になる。
- `initializeExistingRepository`（新規）：履歴の無い完全なフォルダで履歴を始める。目印ファイルがあれば拒否。`.gitignore` を守る。既存の `initializeRepository` の動作は変えていない。
- `createAutosaveCheckpoint`（新規）：`refs/maginalia/autosave` にだけ書き、`main`・インデックス・ファイルは動かさない。Sync は `main` だけを送るため、細かい履歴は送られない。

### E. IPC と入力検証（SEC-02）
- すべて「厳密なキー」で検証（`isBackup*Request`、`isAutosave*Request`）。renderer からはパスを受け取らない。Workdesk・書架の場所は main が決め、`.magi` の種別も確認する（`resolveFolderRoot`）。
- 復元や書き出しの対象フォルダは、main の `showOpenDialog` で利用者が選ぶ。空でなければ拒否し、何も消さない。
- 送信元の確認（`isTrustedSender`）。許可リスト外の URL には送らない（`assertAllowedUrl` 相当、SEC-14）。ループバックの試験ホストは**パッケージ版では無効**。

### F. 状態と失敗（SYNC-24、F1〜F22）
- 失敗しても保存・編集を止めない。offline・5xx・レート制限は「同期待ち」、401 は「再接続が必要」、別アカウントは「確認が必要」で、いずれも送らない。
- 終了時の Sync には予算（数秒）があり、終了を妨げない。

## 4. 意図的にやっていないこと（指摘は歓迎だが、バグではない）
- SYNC-06 の再試行、SYNC-12 の「アカウント作成ページを開く」ボタン、SYNC-17 の対応表の無効化、F3 の `Retry-After` 待ちとバックオフ。
- 書架の取得元 URL からの画像の取り直し。
- 細かい履歴：間隔の設定、間引き・上限、再起動前後の境界の表示、送るコミットへの束ね。履歴の無いプロジェクトでは記録しない（PO 判断待ち）。
- Workdesk・書架の自動同期（idle・定期・終了時）。今は明示と起動時だけ。
- 履歴の枝から新しいプロジェクトを作る・差分表示は #164（次の版）。
- `plan/` への書き戻し（MAGINALIA_IDE の plan 21・31 など）は、ローカルの D:\python\MAGINALIA_IDE で行う（GitHub 側は空）。

## 5. 手元で確認する
```bash
# 依存を入れて build（package-lock は Windows 生成なので Linux では追加のネイティブ部品が要る。Windows ならそのまま）
npm ci
npm run build

# 型検査
npm run typecheck --workspace @maginalia/desktop

# 関連のテスト（模擬の保存先を 127.0.0.1 に立てるので、外には出ない。system の git が必要）
cd apps/desktop
npx vitest run --config vitest.config.mts \
  src/sync src/features/backup-sync src/features/autosave-history \
  src/repository-autosave.test.ts src/preload-api.test.ts
```
- 期待：全 PASS（約 220 件）。`src/repository-service.copy.test.ts` の「does not repair a destination swapped to an alias after allocation」は、この PR の前から Linux のコンテナで失敗する既存の問題です。
- 実アプリでの通し確認（接続 → 保存先作成 → 追加 → 同期 → Workdesk・書架 → 細かい履歴）：`apps/desktop/test/backup-sync-electron-probe.mjs`（冒頭のコメントに実行方法。Windows ではそのまま、Linux では鍵束が要る）。コンテナでは 13/13 PASS。
- 実機（Windows）：PO が `sync-human-notes.ipynb` で確認します（独立 clone、模擬サーバーのみ、削除コードなし）。結果は `sync-result.json`。

## 6. レビューの観点チェックリスト
- [ ] トークン・URL・リポジトリ名・フォルダのパスが、renderer・ログ・`.git/config`・フォルダ内のファイルに出ない。
- [ ] 平文でトークンを保存する経路が無い。
- [ ] push に force・`+`・main 以外の ref が無い。細かい履歴の ref が送られない。
- [ ] 画像・PDF・原本・`assets/`・`projects/`・秘密情報が、どの種類のフォルダからも送られない（検査は `.gitignore` に依存しない）。
- [ ] 利用者の操作なしにリポジトリが作られたり、public になったりしない。
- [ ] 失敗しても保存が止まらない。終了を妨げない。
- [ ] ローカル History の既存の振る舞い（目印ファイル、単一 ref の前提）を、意図した範囲より広げていない。
- [ ] 画面の語彙に開発者用語が出ない（設定画面の最初の接続の説明を除く）。
- [ ] 日本語名・NFC/NFD・深いパスで壊れない。
- [ ] 削除や上書きをするコードが無い（復元・書き出しは空のフォルダだけ）。

## 7. 指摘の書き方
- コード行への指摘は、この PR のコメントに。仕様の疑問（plan の食い違いなど）は #65 / #64 に。
- 「実 GitHub でしか分からない」点は、PO が OAuth App を登録したあとの手動 smoke（#65 §8）で確認します。指摘に「要実機」と付けてください。
