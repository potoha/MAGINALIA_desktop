# バックアップ・同期（Git/GitHub バックアップ）

- 機能の略称：SYNC（要件 ID の接頭辞）
- 追加バージョン：未定（#38 EPIC / #65。本ファイルは第1ブロック PR の範囲だけを書く）
- 状態：**下書き**。ユーザー確認前。「検証済み」は最終チェック後のみ付ける。
- 状態の基準（本ファイル）：その要件の受け入れ条件が、この PR のコードとテストだけで完結していれば「実装済み」。後続スライスの結果が要るものは「未着手」。
- 要件の正本：#65 のコメント（2026-11-27）。SYNC-01〜03・24〜28 は第1ブロック（#153、S1+S2）、SYNC-04〜23・29〜32 と F/SEC の状態は第2ブロック（S3〜S10、#138〜#145）で追記した。
- 対象：プロジェクト・Workdesk・書架の3種（2026-12-07 に Workdesk・書架を追加）。
- 実機の状態：Windows 実機・実 GitHub は未確認（OAuth App は 2026-12-28 に登録済み。`OAUTH_CLIENT_ID` も設定済みで、本物の GitHub での通し確認が残る）。コンテナ内の実 Electron で、模擬サーバー（`apps/desktop/test/fake-git-host.mjs`）に向けた通し確認（接続 → 保存先作成 → 編集 → 今すぐ同期）は 2026-12-07 に通った（`apps/desktop/test/backup-sync-electron-probe.mjs`）。

## 実装方針
- 第2ブロック（S3〜S10）：ネットワーク（device flow、GitHub API）、isomorphic-git、Electron の配線を加えた。置き場所は `apps/desktop/src/sync/`（ロジック）と `apps/desktop/src/features/backup-sync/`（IPC、scheduler、状態ボタン、ダイアログ、Command 登録、preload の `window.maginalia.backup`）。テストは `fake-git-host.mjs`（ループバックで `git http-backend` を包んだ smart HTTP と GitHub API の模擬。offline・401・503・push 拒否・public 化・失効・device の各状態を切り替える）に対して行う。
- 第1ブロック：ネットワーク、Electron、isomorphic-git を使わない純ロジックだけ。置き場所は `apps/desktop/src/sync/`。
- S1：状態の導出（接続・関係・ローカルの3軸 → 表示状態）、Sync の判定表、固定の日本語文言、Command ID の定数。Command Registry への登録は S9。
- S2：machine-local の `sync-remotes.json`（保存先ディレクトリは引数で渡す）。フォルダの対応は `.magi` の UUID で取り、登録時のフォルダの場所（正規化済みルート）を一緒に記録する。同じ UUID が別の場所に現れたら「確認が必要」を返し、接続先を渡さない。
- リスク：`root` の項目は、要件の項目一覧（SYNC-02）に無い追加項目。コピーの検出のために machine-local にだけ置く。
- 表示文言の補足の文（原因ごとの 1 文など）は、草案に文が無いため本 PR で起こした案。

## 要件

### SYNC-01 1 フォルダ = 1 リモートの対応
- 受け入れ条件：同じ `folderId` の登録は 1 件だけ保持される。同じ `folderId` を別の場所から登録しようとすると、既存の登録を変えずに `needs-review` を返す。
- 関連コード：`sync/sync-remotes.ts`（`register`）
- テスト：`sync/sync-remotes.test.ts`（「updates the entry for the same folder instead of duplicating it」「refuses to register the same UUID at a second location」）
- 状態：実装済み
- 備考：対応表の側が本 PR の範囲で、受け入れ条件はここで完結する。リモートの作成（private repo、repo 名、種別ごとの除外）は S5。

### SYNC-02 `.magi` の UUID で対応し、対応表は machine-local に置く
- 受け入れ条件：
  - `sync-remotes.json` の各項目は `folderId`、`kind`、`host`、`owner`、`repo`、`accountId`、`lastSyncedCommit`、`lastSyncAt` と、コピー検出用の `root` だけを持つ。`version` は 1 で、未知の version・欠落・不正な項目・余分な項目（`token` を含む）を持つファイルは、読み込みが `error` を返し、書き換えない。
  - 保存先ディレクトリは引数で渡され、フォルダの中には何も書かない。
  - `.magi`、portable なファイル、`.git/config` に、絶対パス、アカウント情報、リモート URL、トークンが出ない（レジストリを使った後のフォルダを走査して確認する）。
  - 書き込みは、同じディレクトリの一時ファイルに書いて rename する。完了後に一時ファイルが残らない。
  - 日本語名のフォルダと、NFC/NFD の違いのあるパス、大文字小文字だけが違う Windows のパスを、同じ場所として扱う。
- 関連コード：`sync/sync-remotes-schema.ts`（`validateSyncRemoteEntry`、`parseSyncRemotes`）、`sync/sync-remotes.ts`（`SyncRemoteRegistry`、`writeAtomically`）
- テスト：`sync/sync-remotes.test.ts`、`sync/sync-remotes-portable.test.ts`。NOT VERIFIED：Electron の `userData` の下に対応表ができること、実機の `.git/config`（Windows の実アプリで保存先を作り、`userData` とフォルダの中を見る）
- 状態：実装済み
- 備考：実機（Electron の `userData` 配下）での確認は未実施。配線は S8 以降。

### SYNC-03 リモート URL を `.git/config` に書かない。コピーに接続先が付いていかない
- 受け入れ条件：
  - レジストリの操作の前後で、フォルダ内のファイル（`.git/config` を含む）の内容が変わらない。
  - 登録済みのフォルダを複製し、複製側の場所で `resolveFolder` を呼ぶと `needs-review` を返し、接続先（owner、repo）を返さない。
  - fetch/push が URL をコードから明示的に渡すこと（本 PR の範囲外）。
- 関連コード：`sync/sync-remotes.ts`（`resolveFolder`）、`sync/git-transport.ts`（`IsomorphicGitTransport`）
- テスト：`sync/sync-remotes-portable.test.ts`（「does not carry the connection to a copied folder」）、`sync/sync-remotes.test.ts`（「same UUID in another place」）、`sync/git-transport.test.ts`（「never writes the remote URL or credentials to .git/config」）
- 状態：実装済み（第2ブロックで3つ目の条件を満たした：`git-transport.test.ts`「never writes the remote URL or credentials to .git/config (SYNC-03, SEC-03)」）
- 備考：登録側（URL を保存しない、コピーに付かない）は第1ブロックで実装。fetch/push が URL をコードから渡す部分は S6（`apps/desktop/src/sync/git-transport.ts`）。移動したフォルダも同じ扱いになるため、利用者の確認後に `confirmRelocation` で場所を付け替える。
- 備考（場所の同一性の限界）：保存する `root` は表示用の文字列で、同一性の証明ではない。シンボリックリンク、ジャンクション、8.3 短縮名は解決しない。NFC/NFD と Windows の大文字小文字の違いだけを吸収する。別の経路で開いた同じフォルダは `needs-review` になる（安全側）。ドライブ無しの `oo` のようなルートは拒否する。

### SYNC-04 repo は private で作成し、作成直後と各 push の前に private を確認する
- 受け入れ条件：作成 API に `private: true` を渡す。作成応答と、各 push 前の `GET /repos/:o/:r` の `private` が偽なら push せず NEEDS_REVIEW（F18）。
- 関連コード：`sync/hosting-provider.ts`（`createPrivateRepository`、`getRepository`）、`sync/sync-orchestrator.ts`（`runSync`）、`sync/sync-setup.ts`（`setupBackupDestination`）
- テスト：`sync/sync-orchestrator.test.ts`（「creates maginalia-<kind>-<uuid8>」「asks for a private repository」「a repository made public is not pushed to」）。NOT VERIFIED：実 GitHub の応答（実アカウントで保存先を作り、非公開であることを GitHub の画面で見る）
- 状態：実装済み（模擬サーバーで確認。実 GitHub は未確認）

### SYNC-05 repo 名は `maginalia-<kind>-<UUID先頭8桁>`。衝突は接尾辞、同名の既存 repo は再対応の候補
- 受け入れ条件：名前と説明（`MAGINALIA backup`）に私的な語を含めない。422 は `-2` 以降で最大5回。同名の repo が「非公開・接続中のアカウントの持ち物・説明が一致・ブランチやタグが一切無い空のリポジトリ」ときは、途中で切れた前回の作成の続きとして使う。それ以外で、1回目に同名の repo があれば作成せず `existing-repository` を返す。
- 関連コード：`sync/sync-data-boundary.ts`（`backupRepositoryName`、`BACKUP_REPOSITORY_DESCRIPTION`）、`sync/sync-setup.ts`（`setupBackupDestination`）
- テスト：`sync/sync-orchestrator.test.ts`（「repo names carry no private words」「adds -2 to -5」「offers an existing same-name repository」）、`sync/sync-review-fixes.test.ts`（「a destination left half-made is finished on retry」）。NOT VERIFIED：ほかのアカウントの持ち物である同名の repo を使わないこと（模擬サーバーでは作れない形。`setupBackupDestination` の `ownerId` の確認）、実 GitHub の 422
- 状態：実装済み
- 備考：Workdesk の kind は repo 名では `workdesk`（内部の kind は `workbench`）。

### SYNC-06 作成時に `delete_branch_on_merge` を有効にする
- 受け入れ条件：作成後に PATCH する。失敗しても作成は成功扱い。
- 関連コード：`sync/hosting-provider.ts`（`enableDeleteBranchOnMerge`）、`sync/sync-setup.ts`（`setupBackupDestination`）
- テスト：`sync/sync-orchestrator.test.ts`（「creates maginalia-<kind>-<uuid8>」「still sets up when delete_branch_on_merge cannot be turned on」）。NOT VERIFIED：実 GitHub の設定（作った repo の Settings を見る）
- 状態：実装済み（一部）
- 備考：「後で再試行する」は未実装。結果は setup の戻り値に残すだけ（要確認）。

### SYNC-07 ブランチは `main` の1本
- 受け入れ条件：push・fetch は `main` に固定され、他のブランチを作らない。
- 関連コード：`sync/git-transport.ts`（`PUSH_REFSPEC`、`IsomorphicGitTransport`）
- テスト：`sync/git-transport.test.ts`（「fetches and pushes main only」「has no force path」「the tracking ref is never pushed」）
- 状態：実装済み

### SYNC-08 復元：一覧 → 空のフォルダへ clone → `.magi` 検証 → 登録
- 受け入れ条件：MAGINALIA の repo だけを一覧に出す。空でない復元先は拒否し、何も消さない。clone 後に `.git/config` から remote/branch を除く。`.magi` が無い・不正なら登録しない。登録後は通常の Sync が続く。
- 関連コード：`sync/sync-restore.ts`（`listRestoreCandidates`、`restoreBackup`）
- テスト：`sync/sync-restore.test.ts`。NOT VERIFIED：復元のダイアログと実機のフォルダ選び、実 GitHub（Windows の実アプリで「別の端末・以前のバックアップから復元」を実行する）
- 状態：実装済み（ロジックとダイアログ。実機未確認）

### SYNC-09 復元先で Shelf の原本が無い場合は「原本を紐づけ直す」通常状態
- 関連コード：`sync/sync-restore.ts`（`restoreBackup`）、`features/backup-sync/main/backup-sync-main.ts`（`registerBackupSyncMain`）
- テスト：`sync/sync-restore.test.ts`（「a restored Shelf without originals asks for re-linking instead of failing」）、`features/backup-sync/main/backup-sync-main.test.ts`（「is reported as done, asking to link the originals again」）。NOT VERIFIED：書架の画面で原本を紐づけ直せること（復元した書架を開いて原本を指定し直す）
- 状態：実装済み
- 備考：書架 UI の側の「紐づけ直す」導線は既存のものに渡すだけ。Shelf のバックアップ UI 自体が未着手（要確認 8）。

### SYNC-10 認証は OAuth App の device flow。client secret を持たない
- 受け入れ条件：コード要求と polling だけ。`client_id` が空なら始めない。送信先は許可リスト（github.com / api.github.com と、未パッケージのビルドでのループバック試験ホストだけ）。
- 関連コード：`sync/device-flow.ts`（`requestDeviceCode`、`pollForToken`）、`sync/sync-auth.ts`（`beginSignIn`）、`sync/hosting-endpoints.ts`（`githubEndpoints`、`assertAllowedUrl`）
- テスト：`sync/sync-auth.test.ts`（「sends only the public client id」「refuses to start without a client id」「endpoint allowlist」）、`features/backup-sync/main/backup-sync-main.test.ts`（「the loopback test host is never used by a packaged build」）。NOT VERIFIED：実 GitHub の device flow（実アカウントで接続する）
- 状態：実装済み（実 GitHub は NOT VERIFIED。OAuth App の登録は人の作業）

### SYNC-11 GitHub の語彙は初回セットアップだけ
- 関連コード：`features/backup-sync/renderer/register.ts`（`registerBackupSync`、`BACKUP_COMMANDS`、`footerText`）、`sync/sync-messages.ts`（`describeSyncState`）、`features/backup-sync/main/backup-sync-main.ts`（`FAILURE_MESSAGES`）
- テスト：`features/backup-sync/main/backup-sync-main.test.ts`（「normal-UI strings contain no developer or hosting-service words」「the renderer's status and command titles avoid those words outside setup」）、`features/backup-sync/renderer/register.test.ts`（「words outside the first setup」）
- 状態：実装済み

### SYNC-12 初回導線（接続 → コード入力 → 完了検知 → 保存先作成）。コードの期限は15分
- 受け入れ条件：コードを表示しブラウザで確認ページを開く。承認を検知して接続済みを表示。続けて「このプロジェクトのバックアップ先を作成」。期限切れ・拒否は固定文言で再取得を案内。
- 関連コード：`sync/sync-auth.ts`（`beginSignIn`）、`sync/device-flow.ts`（`pollForToken`）、`features/backup-sync/main/backup-sync-main.ts`（`registerBackupSyncMain`）、`features/backup-sync/renderer/register.ts`（`registerBackupSync`）
- テスト：`sync/sync-auth.test.ts`（「stops at the 15-minute deadline without approval」）、`features/backup-sync/main/backup-sync-main.test.ts`（「sign-in that does not finish」）、`features/backup-sync/renderer/register.test.ts`（「the first sign-in in the dialog」）、`test/backup-sync-electron-probe.mjs`。NOT VERIFIED：実ブラウザで確認ページが開き、実 GitHub の承認を検知すること（Windows の実アプリで接続する）
- 状態：実装済み
- 備考：「GitHub アカウントの有無を確認し、無ければ作成ページを開く」段は、説明文だけで専用ボタンは無い（要確認）。ローカル History の無いフォルダ（初回のチュートリアルのプロジェクト）は、保存先作成のときに History を始める（2026-12-07 の通し確認で見つけて修正）。

### SYNC-13 スコープは `repo` のみ。広さを接続画面で説明し、アカウント名を表示
- 関連コード：`sync/hosting-endpoints.ts`（`OAUTH_SCOPE`）、`sync/device-flow.ts`（`requestDeviceCode`）、`features/backup-sync/renderer/register.ts`（`registerBackupSync`）
- テスト：`sync/sync-auth.test.ts`（「requests only the repo scope」）、`features/backup-sync/renderer/register.test.ts`（「the connect screen」）。NOT VERIFIED：実 GitHub の承認画面に出る権限（実アカウントで接続するときに見る）
- 状態：実装済み

### SYNC-14 トークンは safeStorage で暗号化。使えない環境では保存しない（平文禁止）
- 関連コード：`sync/credential-store.ts`（`SafeStorageCredentialStore`）
- テスト：`sync/credential-store.test.ts`（「refuses to save when OS encryption is unavailable」ほか）。NOT VERIFIED：実機の `safeStorage`（Windows の DPAPI、鍵束の無い Linux）（実アプリで接続して `userData` の `sync-credentials.bin` を開く）
- 状態：実装済み
- 備考：Linux で鍵束が無いと Electron は `basic_text` になり、`isEncryptionAvailable()` が偽になる。このときダイアログは「この環境では接続情報を安全に保存できない」を出す（コンテナで確認）。

### SYNC-15 トークンは main プロセスだけ
- 受け入れ条件：preload の `window.maginalia.backup` は状態の列挙値と固定文言だけを返す。
- 関連コード：`features/backup-sync/shared/preload-api.ts`（`createBackupPreloadApi`）、`features/backup-sync/shared/ipc-contract.ts`（`BackupStatusView`）、`features/backup-sync/main/backup-sync-main.ts`（`registerBackupSyncMain`）
- テスト：`features/backup-sync/main/backup-sync-main.test.ts`（「accepts only the contract's fields」「sign-in, create destination, …」）。NOT VERIFIED：実アプリの描画プロセスから見える範囲（開発者ツールで `window.maginalia.backup` の戻り値を見る）
- 状態：実装済み

### SYNC-16 失効は確定した 401 で検知。別アカウントで再接続したら push しない
- 関連コード：`sync/sync-orchestrator.ts`（`runSync`、`stateForFailure`）、`sync/sync-auth.ts`（`beginSignIn`）
- テスト：`sync/sync-orchestrator.test.ts`（「401 is RECONNECT」「another account is NEEDS_REVIEW」）、`sync/sync-auth.test.ts`（「detects an account change on reconnect」）。NOT VERIFIED：実 GitHub で失効させたトークン（GitHub の設定で許可を取り消して同期する）
- 状態：実装済み

### SYNC-17 接続解除はローカルのトークンを消す。リモートは消さない
- 関連コード：`sync/sync-auth.ts`（`disconnect`）、`sync/credential-store.ts`（`SafeStorageCredentialStore`）、`features/backup-sync/main/backup-sync-main.ts`（`registerBackupSyncMain`）
- テスト：`sync/sync-auth.test.ts`（「detects an account change on reconnect」の中の `disconnect`）、`features/backup-sync/main/backup-sync-main.test.ts`（「sign-in, create destination, …」）
- 状態：実装済み（一部）
- 備考：対応表の項目は残す（同じアカウントで再接続すればそのまま再開）。要件の「対応表の接続を無効にする」は、トークンが無ければ送らないことで満たしている扱い（要確認）。GitHub 側の許可の取り消しは案内のみ。

### SYNC-18 ブラウザでの承認以外はアプリ内で完結
- 備考：git、PATH などを利用者に触らせる手順は無い（isomorphic-git を同梱）。
- 関連コード：`sync/git-transport.ts`（`IsomorphicGitTransport`）、`features/backup-sync/renderer/register.ts`（`registerBackupSync`）
- テスト：`sync/git-transport.test.ts`（「the backup code starts no other program」）。NOT VERIFIED：Git の入っていない Windows で、接続から同期まで他の準備が要らないこと（配布版で通して実行する）
- 状態：実装済み

### SYNC-19
- 備考：#65 の要件表に SYNC-19 は無い（欠番）。

### SYNC-20 Sync は `refs/heads/main` だけを対象にする
- 受け入れ条件：refspec を `refs/heads/main:refs/heads/main` に固定。fetch の追跡 ref `refs/remotes/origin/main` は push しない。
- 関連コード：`sync/git-transport.ts`（`PUSH_REFSPEC`）、`repository-local-history.ts`（`SYNC_TRACKING_REF`）
- テスト：`sync/git-transport.test.ts`（「the tracking ref is never pushed」「other refs are still rejected」）、`sync/sync-orchestrator.test.ts`（「a ref left by an earlier build」）
- 状態：実装済み
- 備考：#64 の autosave ref はまだ無い。

### SYNC-21 送るのは意味のある checkpoint だけ
- 受け入れ条件（PO 2026-12-26）：送り方はフォルダごとに選び、既定は手動。作成の画面で尋ね、後から同じダイアログとコマンドパレットで変えられる。
  - 手動：作成直後の 1 回と「今すぐ同期」以外では、通信もファイルの変更もしない。
  - 自動（10・30・60 分ごと）：未送信の保存があれば選んだ間隔で送る。開いたときと起動時の確認、終了時の送信も行う。
  - 自動（終了時のみ）：終了時だけ送る。
  - 15分の idle の送信と「約200文字以上」の条件は廃止した。
  - 保存先の項目は `sync-remotes.json` の `send`（`manual`・`every-10`・`every-30`・`every-60`・`on-close`）。項目が無い記録と復元したフォルダは手動。
- 関連コード：`sync/sync-scheduler.ts`（`SyncScheduler`）、`sync/sync-orchestrator.ts`（`sendAllows`）、`sync/sync-remotes-schema.ts`（`isSyncSendMode`）、`features/backup-sync/renderer/register.ts`（`registerBackupSync`）
- テスト：`sync/sync-scheduler.test.ts`、`sync/sync-review-fixes.test.ts`（「nothing is sent unless the person chose it」）、`sync/sync-orchestrator.test.ts`、`sync/sync-remotes.test.ts`（「stores when to send」）、`sync/sync-restore.test.ts`、`features/backup-sync/renderer/register.test.ts`（「choosing when to send」）。NOT VERIFIED：実アプリで時間の経過と終了時の送信が起きること（Windows の実アプリで 10 分おきに設定して待ち、閉じる）
- 状態：実装済み

### SYNC-22 checkpoint は既存の `createHistorySnapshot` を使う
- 関連コード：`sync/sync-orchestrator.ts`（`runSync`）、`repository-local-history.ts`（`createHistorySnapshot`）
- テスト：`sync/sync-orchestrator.test.ts`（「saved but uncheckpointed changes are checkpointed and pushed」）
- 状態：実装済み
- 備考：History の無いフォルダの初回だけ、保存先作成で `initializeExistingRepository` を使う（新規追加。目印ファイル不要・あれば拒否、`.gitignore` を守る）。

### SYNC-23 排他は既存の `.git/maginalia-operation.lock` に揃える
- 関連コード：`repository-local-history.ts`（`withLocalHistoryOperation`）
- テスト：`sync/git-transport.test.ts`（「the Sync operation and a checkpoint never run at the same time」「a lock held by another process」）
- 状態：実装済み

### SYNC-24 失敗しても、ローカルの保存と編集を止めない
- 受け入れ条件：接続・関係・ローカル・実行中・確認要因の全組み合わせで `deriveSyncState` が例外なく状態を返す。offline、ahead、behind、未 fetch は「同期待ち」、401 は「再接続が必要」に畳まれる。保存を止める状態や動作は定義しない。
- 関連コード：`sync/sync-state.ts`（`deriveSyncState`）、`sync/sync-orchestrator.ts`（`stateForFailure`、`runSync`）
- テスト：`sync/sync-state.test.ts`、`sync/sync-orchestrator.test.ts`（「offline, 503 and rate limit are PENDING; saving still works」）。NOT VERIFIED：同期の途中や失敗の間も実アプリで入力と保存ができること（通信を切って書き、保存する）
- 状態：実装済み
- 備考：受け入れ条件は状態の写像で完結する。保存を妨げない実行（非同期、予算）は S8 で別途確認する。

### SYNC-25 明示操作なしに、公開やリモートの追加を行わない
- 受け入れ条件：`decideSync` が返す動作に、リポジトリの作成・可視性の変更・リモートの追加は無い。保存先が見つからない、または SETUP 外で空の場合は、何も書かず `NEEDS_REVIEW`（remote-missing）になる。
- 関連コード：`sync/sync-decision.ts`（`decideSync`）、`sync/sync-orchestrator.ts`（`runSync`）、`sync/sync-setup.ts`（`setupBackupDestination`）
- テスト：`sync/sync-decision.test.ts`（「has no action that creates a repository」「remote has no branch outside setup」）、`sync/sync-orchestrator.test.ts`（「a deleted destination is NEEDS_REVIEW and is never re-created」）
- 状態：実装済み
- 備考：受け入れ条件は判定表で完結する。実行側の確認は S8。

### SYNC-26 履歴の書き換え、自動マージ、conflict marker の書き込みを行わない
- 受け入れ条件：`decideSync` が返す書き込み動作は push、初回 push、fast-forward の3つだけ。push は `refs/heads/main:refs/heads/main` に固定され、`force` は `false`。push が reject された場合は、再 fetch して再判定する（force に切り替えない）。
- 関連コード：`sync/sync-decision.ts`（`SYNC_REFSPEC`、`decideSync`）、`sync/sync-orchestrator.ts`（`runSync`）
- テスト：`sync/sync-decision.test.ts`（「the only writing actions are push, initial push and fast-forward」）、`sync/sync-orchestrator.test.ts`（「a push rejected once is fetched and decided again」「a persistent push rejection」「diverged: keeps both histories」）
- 状態：実装済み
- 備考：受け入れ条件は判定表で完結する。事前・事後の refs 検証（EXT-02）は S6/S8。

### SYNC-27 diverged では、両方の履歴を保ち、作業ツリーを変更しない
- 受け入れ条件：relation が diverged のとき、`decideSync` は `keep-both`（`mutatesRepository: false`）、結果の状態 `NEEDS_REVIEW`、原因 `diverged` を返す。他の入力（未保存の編集、SETUP）の組み合わせによらず書き込み動作にならず、入力を変更しない。表示は「同期に確認が必要」と原因の 1 文で、ローカルの内容が保たれる旨を含む。
- 関連コード：`sync/sync-decision.ts`（`decideSync`）、`sync/sync-messages.ts`（`describeSyncState`）
- テスト：`sync/sync-decision.test.ts`（「diverged is read-only for every combination」）、`sync/sync-messages.test.ts`、`sync/sync-orchestrator.test.ts`（「diverged: keeps both histories」）
- 状態：実装済み
- 備考：実際に refs と作業ツリーが変わらないことの確認（実 Git）は S6/S8。

### SYNC-28 fast-forward のみで進める
- 受け入れ条件：behind のとき、作業ツリーに未保存の編集が無ければ fast-forward、あれば fast-forward せず保存を待って再判定する（「同期待ち」）。merge、rebase、reset に当たる動作は定義しない。
- 途中停止からの復旧：書き換える前に `.git/maginalia-receive.json` に「どの版からどの版へ」を記録する。次の履歴の操作が、各ファイルが古い版か新しい版のどちらかである（または無い）ことを確かめて最後まで進める。どちらでもないファイルがあれば何も書かず、「確認が必要」にして名前を示す。
- 受け取り後：開いている文書のうち未保存の編集が無いものは読み直す。編集があるものはそのままで、保存は外部変更として止まる（上書きしない）。
- 関連コード：`sync/sync-decision.ts`（`decideSync`）、`sync/sync-repository.ts`（`fastForwardMain`）、`repository-receive.ts`（`beginReceive`、`recoverPendingReceive`）、`features/backup-sync/renderer/register.ts`（`registerBackupSync`）、`markdown-file-service.ts`（`acceptForOwner`）
- テスト：`sync/sync-decision.test.ts`、`sync/sync-orchestrator.test.ts`（「behind: fast-forwards」「behind with unsaved edits」）、`sync/sync-review-fixes.test.ts`（「an interrupted receive finishes by itself」「an open document follows a receive」）、`features/backup-sync/renderer/register.test.ts`（「what a receive does to open documents」）。NOT VERIFIED：書き換えの途中でアプリが落ちたときに記録が先に残っていることと、実アプリのエディタが読み直すこと（受け取りの最中にアプリを終了して起動し直す。開いた文書に別の端末の変更を受け取る）
- 状態：実装済み
- 備考：plan 21 への明文化（D 案）は別途。

### SYNC-29 `.gitignore` の既定を冪等に追記する
- 受け入れ条件：保存先作成時に不足分だけを追記し、既存行は変えない。History の無いフォルダでは History を始める前に書く。
- 関連コード：`sync/sync-data-boundary.ts`（`ensureBackupGitignore`、`GITIGNORE_DEFAULTS`）、`sync/sync-setup.ts`（`setupBackupDestination`）
- テスト：`sync/sync-orchestrator.test.ts`（「.gitignore defaults are appended once and existing lines are kept」「files excluded from backup never enter the new History」）
- 状態：実装済み
- 備考：除外の既定は、Shelf が `sources/`、`covers/*`（`covers/README.md` は許可）、画像・PDF・音声・動画・Office・電子書籍・圧縮ファイル。Workdesk が `projects/`（SYNC-34 で含めたときは、子ごとに Project の除外を使う）。Project が `assets/`（要確認 4）。
- 備考（PO 2026-12-07）：Shelf は「データベースだけ」を送る。送るのは記録のテキスト（`json`・`jsonl`・`yaml`・`yml`・`md`・`txt`・`magi`・`csv`・`tsv`・`bib`・`ris`）と `.gitignore` だけで、それ以外は除外扱い（`isExcludedPath`）。`.gitignore` に無い未知のファイルが履歴に入っていたら、送らずに「同期に確認が必要」になる。画像は送らず、記録の側に取得元 URL を持たせ、別の端末ではそこから取り直す（取り直しの機能は未実装）。
- 備考：Workdesk の子プロジェクト（自分の `.git` を持つ）は、既存の `historyExcludedChildDirectories` で検証したうえで走査から外す（`SyncDeps.historyOptions`）。
- 備考：フォルダ作成時（Project・Shelf の新規作成）の追記は未実施。保存先作成時だけ。

### SYNC-30 push 前の検査（除外パターン、大きすぎるファイル、秘密情報）
- 受け入れ条件（PO 2027-01-01）：該当があれば push せず NEEDS_REVIEW。パス名は画面に出すがログに残さない。
  - 1 ファイルは 16 MiB まで。超えるファイルがあるときは、原因 `file-too-large` でそのファイル名を画面に出し、バックアップに含まれないフォルダ（プロジェクトなら `assets/`）へ移すよう案内する。
  - 合計 128 MiB、10,000 ファイルを超えるときも、同じ原因の NEEDS_REVIEW にする（再試行待ちの PENDING にしない）。原因の 1 ファイルは決まらないので、名前は出さない。
  - 秘密情報があるときは、原因 `secret-detected` で最初に見つかったファイル名を出す（1 件で足りる）。
  - 最初の版を記録できないときは、保存先を作らず、登録もしない（SYNC-31 と同じ）。History が使用中のときは、「今すぐ同期」と同じく少し待つよう案内する。
  - フォルダを History と比べられないときは、未送信ありと数える（フッターに「同期しました」と出さない）。
  - push 前の検査の 100 MiB 超の停止は、二段目の防御としてコードに残す（利用者向けの受け入れ条件にはしない）。
- 秘密情報の規則は `secret-patterns.ts` の 1 か所（ローカル History・作業ツリー取得・push 前スキャンで `isSecretFileName` と `containsSecretMarker` を共通利用）。UTF-8/ASCII に加え UTF-16LE/BE（日本語などの非 ASCII 文字がトークンに隣接しても境界判定が壊れないようデコードして検査）と大きいファイル全体を調べる。`.gitignore` で無視していて追跡していないファイルは読まない。
- 原因が未送信の履歴にだけ残っている（利用者がファイルを外した）場合は、未送信分を今のフォルダの 1 つの版にまとめて検査し直し、リモートの事前確認がすべて通ってから `main` を切り替えて送る（オフラインや競合時は未送信のローカル履歴を保持する）。送信済みの履歴は変えない。
- 関連コード：`sync/sync-data-boundary.ts`（`scanOutgoing`、`reviewCauseFor`）、`sync/sync-orchestrator.ts`（`checkpointBlock`）、`sync/sync-setup.ts`（`setupBackupDestination`）、`repository-filesystem.ts`・`repository-local-history.ts`（エラーの `paths` と `oversize`）、`secret-patterns.ts`（`isSecretFileName`、`containsSecretMarker`）、`sync/sync-repository.ts`（`writeSquashed`、`publishSquashed`）
- テスト：`sync/sync-orchestrator.test.ts`（「excluded content committed later blocks the push」「warns above 50 MiB and blocks above 100 MiB」「limit is NEEDS_REVIEW, not a retry」「a secret in a file .gitignore leaves untracked is not read」「a secret in the contents of an ordinary file, removed again」）、`sync/sync-review-fixes.test.ts`（「secrets in other encodings」「removing the offending file clears the block」）、`secret-patterns.test.ts`、`sync/sync-setup.test.ts`（History が使用中）、`features/backup-sync/renderer/register.test.ts`（「files that stop a send」）、`features/backup-sync/main/backup-sync-main.test.ts`。アプリの通常の操作（保存先の作成と「今すぐ同期」の IPC）は、`features/backup-sync/main/backup-sync-main.test.ts` の「files that stop a send, through setup and Sync now (SYNC-30)」で確かめる。「warns above 50 MiB and blocks above 100 MiB」は外から作った commit での二段目の確認。外の Git ツールで commit 済みの秘密情報、16 MiB を超えるファイル（合計・件数の超過も）は、最新の commit の検査でも止まり続け、戻る操作は無い（別の作業）。NOT VERIFIED：実アプリのフッターとダイアログ
- 状態：実装済み

### SYNC-31 過去の History に入った原本にも効かせる
- 受け入れ条件：保存先作成の前に History 全体を検査し、該当があれば何も作らず止める（F20）。
- 関連コード：`sync/sync-setup.ts`（`setupBackupDestination`）、`sync/sync-data-boundary.ts`（`scanOutgoing`）
- テスト：`sync/sync-orchestrator.test.ts`（「stops before creating anything」「originals that were removed again」「a secret in the contents of an ordinary file, removed again」）、`features/backup-sync/main/backup-sync-main.test.ts`
- 状態：実装済み

### SYNC-32 将来拡張（Shelf から Project へ貼った画像）
- 状態：対象外（要件にしない）

## 失敗パス（F1〜F22）とセキュリティ境界（SEC-01〜10）の状態
- F1 offline・F3 レート制限・F17 5xx：PENDING（`sync-orchestrator.test.ts`「offline, 503 and rate limit are PENDING…」）。`Retry-After` を待つ処理とバックオフは未実装で、次のトリガーで再試行する（要確認）。
- F2 401・F21 資格情報の破損：RECONNECT。F4 diverged・F5 保存先の削除・F15 別アカウント・F18 public 化・F20：NEEDS_REVIEW。F6 push 拒否は force にしない。F7 大きい blob・F11 秘密情報：送らない。F8 ロック競合：lock-held。F10 日本語・NFD・深いパス：`git-transport.test.ts`。F12：保存しない。F13：`sync-auth.test.ts`。F14：接尾辞。F16 終了時の予算：PENDING（`sync-orchestrator.test.ts`、`sync-scheduler.test.ts`）。F19：復元で紐づけ直し。F22：SETUP 中だけ初回 push。
- F9（checkpoint の中断）：既存の History の復旧に任せており、Sync 側の専用テストは無い。
- SEC-01〜05：`credential-store.test.ts`、`git-transport.test.ts`（`.git/config` に URL・認証なし）、`sync-redaction` のテスト。SEC-06：scope は `repo` のみ。SEC-07：F18。SEC-08：force の経路なし。SEC-09：SYNC-30。SEC-10：repo 作成は `setupBackupDestination` だけ。SEC-14（追加）：許可リスト外の URL には送らない。
- いずれも模擬サーバーでの確認。実 GitHub・Windows 実機は未確認。

## 要確認
- `decideSync` の `resultState` は、Sync 軸（リモートとの関係）だけの結果。ローカル軸（未保存の編集など）を含まない。表示は必ず `deriveSyncState` を通す（例：equal で未保存の編集があると、`resultState` は SYNCED だが表示は SAVED_ONLY）。整合性は `sync-decision.test.ts` で確認している。
- 表示状態の優先順位：草案は SAVED_ONLY の順位を決めていない。本 PR は、RECONNECT > NEEDS_REVIEW > PENDING > SAVED_ONLY > LOCAL_ONLY_SAVED > SYNCED とし、実行中は SYNCING を最優先にした（`apps/desktop/src/sync/sync-state.ts`（`derived`） のコメント）。
- behind と未 fetch を PENDING（同期待ち）に写像した。草案の表に該当行が無い。
- offline のときは、equal・clean でも「同期済み」にしない（plan 21:126）ため PENDING。
- 表示文言のうち、補足の文と原因ごとの 1 文は本 PR の案。
- SETUP 外で remote が空のときは、NEEDS_REVIEW（remote-missing）にした。remote-not-found と同じ原因・同じ文言になる（F22 に合わせた案）。
- `wait-for-save`（behind で未保存の編集あり）の結果状態を PENDING にした。草案に結果の状態の記載が無い。
- SYNCING は、実行中なら RECONNECT と NEEDS_REVIEW より上に表示される（草案は RECONNECT > NEEDS_REVIEW > PENDING > SYNCING の順で、「実行中のみ最優先で表示してよい」としている）。
- `reviewCause` の明示値は、relation 由来の diverged より優先される（例：diverged かつ account-mismatch なら、原因は account-mismatch）。
- `FetchedRelation`（`sync-decision.ts`）から `SyncRelation`（`sync-state.ts`）への写像はまだ無い。`remote-empty` と `remote-not-found` は、`decideSync` が返す `reviewCause` 経由で `deriveSyncState` に渡す想定。写像は S8 で定義する。

### 第2ブロック（S3〜S10）で決めたこと
1. ローカル History は `refs/remotes/origin/main` だけを追加の ref として許容する（他の ref は従来どおり拒否）。
2. fetch の refspec は仮想 fs でメモリ上だけで渡し、`.git/config` に書かない。復元の clone 後は config から remote/branch を削除する。
3. 背景トリガー（定期・終了時）は fast-forward しない（開いている文書の下でファイルを書き換えないため）。明示・project-open・起動時だけ fast-forward する。
4. 除外の既定（SYNC-29 の備考）。
5. コピーされたフォルダ（同じ UUID が別の場所）は NEEDS_REVIEW（remote-missing）として扱う。
6. HTTPS の認証は username `x-access-token`、password にトークン（実 GitHub で要確認）。
7. 持ち主のプロセスが終了しているロック（この端末のアプリが書いた形式のもの）は、次の履歴の操作で回収する。終了時は実行中の同期を予算内で待ち、超えたら中断させる。
8. UI：ダイアログの上部で「プロジェクト / Workdesk / 書架」を切り替える（2026-12-07 追加）。ツールバーの状態ボタンは開いているプロジェクトの状態を表す。Workdesk と書架の場所は main プロセスが決める（`resolveFolderRoot`、`.magi` の種別も確認）。Workdesk・書架の同期の契機は、明示操作と起動時（設定済みのときだけ）。Workdesk・書架は保存の通知が無いので、自動の設定では間隔ごとと終了時に確認する。書架を fast-forward したら書架を読み直す。
9. ローカル History の無いフォルダは、保存先作成のときに History を始める（`.gitignore` を書いてから。目印ファイル `MAGINALIA-INCOMPLETE.txt` があれば始めない）。
10. SYNC-06 の再試行、SYNC-12 のアカウント作成ボタン、SYNC-17 の対応表の無効化、F3 の `Retry-After` は未実装。

## フッターの状態表示

### SYNC-33 同期の状態と自動同期の設定をフッターに常に出す
- 受け入れ条件（PO 2026-12-28）：
  - マウスを乗せなくても、開いているプロジェクトの状態が文で読める：「HH:MM 同期しました」（当日でなければ日付を付ける）、「未同期のコンテンツがあります」、「同期しています」（自動同期中は「（自動同期オン）」を付ける）。再接続・要確認・未設定はその旨を出す。
  - 未同期の判定は、最後に送った版と今のフォルダの中身を比べる（読むだけで、何も書かない）。
  - 設定（手動同期、自動同期（10・30・60分）、終了するときに同期）をフッターで変えられる。保存先が無いときは出さない。
  - アイコンは Material Symbols（Apache-2.0）の必要な形だけを同梱する（`icons.ts`）。状態に合わせて変わる。
  - ☁ を押すと、最後に同期した時刻、状態、「今すぐ同期」を持つ小さな欄を開く。
  - 部品は画面の形ごとの土台に差し込む。クラシックは `footerHost`、natural は今ある下の帯の中（exo protocol 1.8 の `mountBackupStatus`。帯は増やさない、PO 2026-12-28）。シンプルの画面はまだ接続していない。
- 関連コード：`features/backup-sync/renderer/register.ts`（`footerText`、`footerIcon`、`registerBackupSync`）、`features/backup-sync/renderer/icons.ts`（`BACKUP_ICONS`）、`features/backup-sync/main/backup-sync-main.ts`（`registerBackupSyncMain`）、`renderer/main.ts`（`mountBackupStatus`）
- テスト：`features/backup-sync/renderer/footer-text.test.ts`、`features/backup-sync/renderer/register.test.ts`（「the footer」）、`features/backup-sync/main/backup-sync-main.test.ts`、`test/backup-sync-electron-probe.mjs`。NOT VERIFIED：画面上の見え方とアイコンの形、クラシックと natural の下の帯に入ること、シンプルの画面に出ないこと（各画面の形に切り替えて下の帯を見る）
- 状態：実装済み（模擬サーバーと Linux で確認。実 GitHub・Windows は未確認）

## Workdesk の子プロジェクト

### SYNC-34 Workdesk のバックアップ 1 つに、中のプロジェクトも含められる
- 受け入れ条件（PO 2026-12-29。作業記録は `specs/001-workdesk-single-backup/`）：
  - Workdesk のダイアログに「中のプロジェクトも含める」を置く。既定はオフ。保存先の作成時にも、作成後にも選べる。選んだだけでは送らない。
  - オンのとき、Workdesk と含まれる子プロジェクトを 1 つの保存先に送る。含まれるのは、Workdesk の一覧にあり、Workdesk のフォルダの中にあって、自分の保存先を持たないプロジェクト。あとから加えたものは次の送信で入る。一覧に無いフォルダと、子の `.git` は送らない。子の中の除外は、プロジェクト単独のとき（SYNC-29・30）と同じ。
  - 送り方が「手動」でも、別のプロジェクトを開いたときと、アプリを閉じるときに送る。開く前に、書いていたプロジェクトの保存を済ませる。圏外なら次の機会に送る。
  - 子プロジェクトが自分の保存先を持ち、最初のバックアップが届いたら、次の Workdesk の版から自動で外す。届くまでは含めたままにする。独立したことは `.maginalia/workdesk-independent-projects.json`（プロジェクトの UUID だけ）で別の端末にも伝える。過去の版は書き換えない。Workdesk に戻す操作は無い。
  - 外す・オフにする・外れた版を受け取る・受け取りが中断する、のどれでも、端末のファイルは消さない。
  - 含まれるプロジェクトを開いているとき、フッターとダイアログは Workdesk の状態を示し、「Workdesk のバックアップに含まれています」と表示する。「今すぐ同期」は Workdesk を同期する。
  - Workdesk を復元すると、子プロジェクトが一覧に出て開ける。設定は、受け取った版に `projects/` があるかに合わせる。
  - 含められないプロジェクトは、理由（自分の保存先がある・フォルダの中に見つからない）と件数を示す。
- 子プロジェクトの表示名は原稿の見出しから作られるため、Workdesk の履歴での照合には使わない（UUID と場所で照合する）。
- 上限：Workdesk と含まれるプロジェクトの合計が、ローカル履歴の上限（10,000 ファイル・128 MB）に収まること。
- 関連コード：`workdesk-service.ts`（`historyChildZones`、`recordIndependentProjects`）、`repository-local-history.ts`（`includedDirectories`）、`repository-receive.ts`（`departedProjects`）、`sync/sync-orchestrator.ts`（`sendAllows`）、`features/backup-sync/main/backup-sync-main.ts`（`holdingWorkdesk`）、`features/backup-sync/renderer/register.ts`（`includePicker`）
- テスト：`features/backup-sync/main/workdesk-projects.test.ts`、`features/backup-sync/renderer/register.test.ts`、`sync/sync-remotes.test.ts`、`test/backup-sync-electron-probe.mjs`。NOT VERIFIED：Workdesk と中のプロジェクトの合計が 10,000 ファイル・128 MB を超えるときの扱い（超える大きさの Workdesk で同期する）、実アプリの終了時の送信と復元後の画面（Windows の実アプリで確かめる）
- 状態：実装済み（模擬サーバーと Linux で確認。実 GitHub・Windows は未確認）
