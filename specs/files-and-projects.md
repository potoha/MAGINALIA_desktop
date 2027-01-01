# Research Table・Project・保存・タブ

- 機能の略称：PRJ
- 書き方：2026-12-29 に、動いているコードから書き起こした（PO「説明書とコマンドレイヤーを活用して逆順で」）。新しい約束は足していない。コードを変えるときは、ここの受け入れ条件とテストを守る。
- コマンドの一覧は `specs/commands.md`。計画書（MAGINALIA_IDE/plan）との照合は NOT VERIFIED（クラウドから読めない）。
- 対象外：「ファイル」パネルの一覧・キー・ドラッグは NFL、別の Project の文書を見るだけで開くのは MPV、バックアップは SYNC。

## 要件

### PRJ-01 Research Table を作る・開く
- 受け入れ条件：フォルダーを選んで作る、または開く。中身のある普通のフォルダーを Research Table にするときは先に確かめ、目印のファイルのほかは何も変えず、何も足さない。Git の準備はしない。確かめている間に中身が変わったら、目印を書かない。目印が食い違うフォルダーは、読むことだけできる状態で開き、勝手に選んだり作り直したりしない。
- 関連コード：`workdesk-service.ts`（`prepareAdoption`、`adoptPreparedFolder`、`inspectIdentityRecoveryForActivation`）、`workdesk-ipc.ts`（`createWorkdeskHandlers`）
- テスト：`workdesk-service.test.ts`、`workdesk-ipc.test.ts`

### PRJ-02 前回の続きと、Research Table に戻る
- 受け入れ条件：起動したとき、前回の Research Table と Project を開き直す。Project が見つからないときは Research Table を開いたままにして理由を出す。前回の記録が無いときだけ、フォルダーを選ぶ案内を出す。「Research Table に戻る」は覚えているものだけに戻り、ほかを推測して開いたり、選ぶ窓を出したりしない。
- 関連コード：`renderer/workdesk-startup.ts`（`shouldPromptForPrimaryWorkdesk`、`restoreRememberedWorkdeskContext`）、`renderer/workdesk-return.ts`（`restoreWorkdeskForReturn`）
- テスト：`renderer/workdesk-startup.test.ts`、`renderer/workdesk-return.test.ts`、`test/workdesk-navigation-acceptance-smoke.mjs`

### PRJ-03 Project を作る・加える・開く
- 受け入れ条件：Research Table を開いているときに作った Project は、その Research Table に入る。今ある Project は、フォルダーを確かめてから加える。ほかの Research Table のものは加えず、理由を出す。どの Research Table にも入っていない Project は、聞いてから、加えずに開ける。Project のフォルダーの場所はこの PC だけの記録に持ち、持ち運べるファイルには書かない。
- 関連コード：`workdesk-ipc.ts`（`createWorkdeskHandlers`）、`project-service.ts`（`createForWorkdesk`、`validateProjectRoot`）、`renderer/project-creation-routing.ts`（`routeCreateProjectAction`）
- テスト：`workdesk-ipc.test.ts`、`workdesk-service.test.ts`、`renderer/project-creation-routing.test.ts`、`test/open-unlinked-project-smoke.mjs`

### PRJ-04 Project を一覧から外す
- 受け入れ条件：確かめてから、Research Table の一覧からだけ外す。Project のフォルダーとファイルは消さない。
- 関連コード：`workdesk-ipc.ts`（`removeWorkdeskProject`）、`workdesk-service.ts`（`unregisterProject`）
- テスト：`workdesk-service.test.ts`、`workdesk-ipc.test.ts`

### PRJ-05 文書を Project へコピー
- 受け入れ条件：Research Table にある文書を、選んだ Project へ別の文書として写す。写す前に今の文書を保存する。Project と文書の種類を聞き、「本文」をはじめから選んだ状態にはしない。同じ名前があれば別の名前にする。元の文書は変えない。
- 関連コード：`workdesk-ipc.ts`（`copyWorkdeskFileToProject`）、`project-service.ts`（`readCopySourceForOwner`、`copySourceToProjectForOwner`）
- テスト：`workdesk-ipc.test.ts`、`project-service.test.ts`

### PRJ-06 新しい文書
- 受け入れ条件：Project には本文・メモ・下書き・その他を作れる。Research Table に直接置けるのは、本文のほかの 3 種類だけ。選んでいるフォルダーがあれば、その中にできる。
- 関連コード：`workdesk-ipc.ts`（`createWorkdeskFile`）、`project-service.ts`（`createFileForOwner`）
- テスト：`workdesk-ipc.test.ts`、`project-service.test.ts`、`test/explorer-smoke.mjs`

### PRJ-07 名前の変更・移動・ごみ箱
- 受け入れ条件：文書の拡張子は、入力で省いても残る。同じ名前があるとき、使えない名前、フォルダーを自分の中へ移すときは、何も変えずに理由を出す。大文字と小文字だけの変更はできる。開いているタブは新しい場所に付いていく。保存していない変更があるときは、名前の変更と移動をしない。前の名前へのリンクは書き換えず、残っている文書の数を知らせる。ごみ箱へ移すときは先に聞き、保存していない変更があればそれも伝え、OS のごみ箱へ入れる。
- 関連コード：`document-workspace.ts`、`renderer/main.ts`（`moveExplorerEntry`）
- テスト：`document-workspace-explorer-move.test.ts`、`renderer/explorer-tree-model.test.ts`、`test/explorer-smoke.mjs`

### PRJ-08 保存
- 受け入れ条件：最後に打ってから 1 秒で、文書ごとに自動で保存する。「保存」は待たずに同じ順番で書き、二重には書かない。保存の間に打った分は、続けて保存する。失敗したら「未保存」のままにして理由を出す。
- 関連コード：`renderer/autosave-coordinator.ts`（`AutosaveCoordinator`、`DEFAULT_AUTOSAVE_DELAY_MS`）
- テスト：`renderer/autosave-coordinator.test.ts`

### PRJ-09 終了のとき
- 受け入れ条件：保存が終わるまで閉じない。失敗したら開いたままにし、もう一度試せる。保存せずに閉じるのは、使う人が選んだときだけ。
- 関連コード：`autosave-shutdown.ts`（`AutosaveShutdownCoordinator`、`WindowCloseFlushGuard`）
- テスト：`autosave-shutdown.test.ts`

### PRJ-10 タブ
- 受け入れ条件：同じ文書は 1 つのタブで開き、もう一度開くとそのタブへ移る。次・前のタブは端で反対の端へ回り、タブが 2 つ以上あるときだけ使える。タブを替えても、それぞれの書きかけは残る。保存していないタブを閉じるときは、先に自動保存し、できれば聞かずに閉じる。保存できないときだけ聞き、「やめる」を選べば何も変わらない（設定のタブは SET-01）。Project を替えるときは、先にすべてのタブを保存し、次の Project が開けてから前のタブを閉じる。
- 関連コード：`renderer/document-tab-commands.ts`（`adjacentTabDocumentId`、`registerDocumentTabCommands`）、`renderer/project-controller.ts`（`ProjectNavigationController`）、`renderer/document-sessions.ts`（`DocumentSessionStore`）、`renderer/controller.ts`（`closeDocumentView`）
- テスト：`renderer/command-coverage.test.ts`、`renderer/controller.test.ts`、`renderer/project-controller.test.ts`、`renderer/document-sessions.test.ts`

## 要確認
- Research Table と Project のいくつかの知らせは、英語のまま。
- OS のごみ箱から戻したあとの表示、共有フォルダーでの動きは、自動テストが無い。
