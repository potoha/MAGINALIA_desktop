# Data Model: 役割とファイルの対応

保存するデータは変えない。ここでは、どの記号をどこへ移すかを決める。パスは `apps/desktop/src/` から。

## 本体側（`main.ts`）

| 段 | 新しいファイル | 移すもの（今の `main.ts` の記号） |
|---|---|---|
| M1 | `smoke/smoke-modes.ts`、`smoke/smoke-runner.ts` | `--smoke…` の読み取り、`fail…Smoke`・`complete…Smoke`、`createMainWindow` の中の smoke の分岐、smoke のときの読み込みの引数 |
| M2 | `app-shell/startup-window.ts` | `startupProgress…` の状態、`brandAssetRoots` から `completeStartupProgress` まで |
| M2 | `app-shell/autosave-quit.ts` | `pendingAutosaveQuit`、`requestRendererAutosaveFlush`、`handleAutosaveFlushResponse` |
| M2 | `app-shell/main-window-ipc.ts` | `mainWindowIpc`、`rendererDocumentUrl`、`isTrustedRendererUrl`、`isLiveMainWindowSender`、`isTrustedMainWindowEvent`、解除の一覧 |
| M3 | `app-shell/explorer-main.ts` | `documentWorkspaceHandlers`、`explorerExcludedRelativeRoots`、`isPermittedExplorerFolder`、`explorerHandlers`、`explorerRefreshedFiles`、`handleOpenMarkdown`、`handleSaveMarkdown` |
| M3 | `app-shell/workdesk-main.ts` | `projectHandlers`、`workdeskHandlers`、`workdeskHistoryZones`、`logWorkdeskPersistenceDiagnostic` |
| M3 | `app-shell/export-main.ts` | `createIsolatedPdfWindow`、`exportHandlers` |
| M3 | `app-shell/repository-main.ts` | `repositoryHandlers` |
| M3 | `app-shell/mods-main.ts` | `requestRendererModCapability`、`resolveModCapability`、`handleLoadMods` から `handleRespondModCapability` まで |
| M3 | `app-shell/collector-main.ts` | `runCollectorSaveDestinationCommand`、`getCollectorLink`、`handleCollectorLinkRequest` |
| M3 | `app-shell/first-run-main.ts` | `createFirstRunCoordinator`、`shouldOpenFirstRunSetup`、初回設定の 2 つの通信 |
| M4（待つ） | `app-shell/shelf-main.ts` | `getConfiguredPrivateShelf`、`getActivePrivateShelfForDesktop`、`getReviewerShelfWriteCoordination`、`changePrivateShelf`、`shelfHandlers`、`resolveActiveShelfRoot`、`resolveShelfWriteTarget` |
| M4（待つ） | `app-shell/reviewer-main.ts` | `getReviewerProcessManager`、`getReviewerViewController`、`createReviewerEmbeddedHostForMain`、`handleReviewerCaptureApproved` |

`main.ts` に残すもの：先頭の 3 つの確認（research.md R5）、サービスを作る所、`createMainWindow`、`frameRestarter`、`features/` の登録、`autosaveShutdown`、`app.on(…)`。

## 画面側（`renderer/main.ts`）

| 段 | 新しいファイル | 移すもの（今の `renderer/main.ts` の記号） |
|---|---|---|
| R1 | `renderer/shell/workbench-html.ts` | `app.innerHTML` に入れる HTML |
| R1 | `renderer/shell/first-run-screen.ts` | `initializeFirstRunScreen` |
| R1 | `renderer/shell/desktop-api.ts` | `getWorkspaceApi`、`getProjectApi`、`getWorkdeskApi`、`getExplorerApi`、`getReferencesApi`、`getExportApi`、`getModApi`、`getRepositoryApi` と、その型 |
| R2 | `renderer/shell/properties-panel.ts` | `PropertiesFormTarget`、`activeProperties` から `reloadPropertiesPanel` まで |
| R2 | `renderer/shell/repository-view.ts` | `repositoryKindLabels`、`formatHistoryTimestamp`、`renderRepositoryState`、`renderRepositoryHistoryState` |
| R2 | `renderer/shell/document-tabs.ts` | `closeDocumentTabView`、`renderDocumentTabs`、`mainTabDocumentIds` |
| R3 | `renderer/shell/explorer-view.ts` | `EXPLORER_…` の定数と状態、`renderProjectState`、`renderExplorerRows` など、エクスプローラーの表示と操作 |
| R3 | `renderer/shell/workdesk-session.ts` | `activeWorkdesk…` の状態、`openWorkdeskProjectResult`、`activateWorkdesk`、`rememberActiveWorkdeskContext` など |
| R3 | `renderer/shell/project-creation.ts` | `beginProjectCreation` から `bindProjectMenuTriggerKeyboard` まで、`submitProjectCreation` |
| R4 | `renderer/shell/commands/document.ts`、`view.ts`、`table.ts`、`project.ts`、`application.ts` | `commandRegistry.register` の直書き。コマンド ID の 2 つ目の区切りで分ける |
| R5（待つ） | `renderer/shell/shelf-search.ts`、`renderer/shell/reviewer-service.ts` | `renderShelfState`、`renderProjectSearchState`、`runUnifiedSearch` など、`sendReviewerServiceBounds` から `setReviewerServiceViewOpen` まで、`openReviewerAt`、`getLibraryApi`、`getShelfApi`、`getProjectSearchApi` |

## 守る規則

- `app-shell/` と `renderer/shell/` のファイルは `main.ts`・`renderer/main.ts` を import しない。
- 変わる値は `() => 値` で受け取る。受け取った値を部品の中に写して持たない。
- 保存、排他、パスの検査、送り主の検査は、今ある部品を通す。書き直さない。
- 新しいファイルは 1 つ 600 行までを目安にする。超えるなら役割が 2 つ入っていないかを見る。
