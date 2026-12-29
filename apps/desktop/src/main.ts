import {
  app,
  BrowserWindow,
  Menu,
  WebContentsView,
  clipboard,
  dialog,
  ipcMain,
  net,
  screen,
  safeStorage,
  shell,
  type IpcMainInvokeEvent,
  type LoadFileOptions,
  type MessageBoxOptions,
  type OpenDialogOptions,
  type OpenDialogReturnValue,
  type WebContents
} from "electron";
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { PRODUCT_DISPLAY_NAME, brandVersionString } from "./branding";
import { findApplicationIconPath, findBrandAssetPath } from "./brand-assets";
import {
  brandProgressUpdateScript,
  createBrandProgressState,
  renderBrandProgressHtml,
  type BrandProgressState,
} from "./brand-progress";
import { runBrandProgressElectronSmoke } from "./brand-progress-smoke";
import { RendererStartupGate, StartupProgressReadiness } from "./startup-progress-lifecycle";
import { DocumentWorkspaceService, isExcludedRelativeName } from "./document-workspace";
import {
  createDocumentWorkspaceHandlers,
  createExplorerHandlers,
  CREATE_EXPLORER_FOLDER_CHANNEL,
  DELETE_EXPLORER_FILE_CHANNEL,
  MOVE_EXPLORER_ENTRY_CHANNEL,
  LIST_EXPLORER_CHANNEL,
  type ExplorerRefreshedFiles,
  OPEN_DOCUMENT_CHANNEL,
  OPEN_MANUSCRIPT_CHANNEL
} from "./document-workspace-ipc";
import { MarkdownFileService, sessionKeyForPath } from "./markdown-file-service";
import {
  CREATE_PROJECT_CHANNEL,
  CREATE_PROJECT_FILE_CHANNEL,
  OPEN_PROJECT_CHANNEL,
  OPEN_PROJECT_FILE_CHANNEL,
  RESTORE_PROJECT_CHANNEL,
  createProjectHandlers
} from "./project-ipc";
import { FileProjectPathStore, ProjectService } from "./project-service";
import { FileWorkdeskPathStore, WorkdeskService } from "./workdesk-service";
import { registerSettingsPanelMain } from "./features/settings-panel/main/register-main";
import { registerThemeMain } from "./features/theme/main/theme-main";
import { registerBackupSyncMain, type BackupSyncMainRegistration } from "./features/backup-sync/main/backup-sync-main";
import { registerExportPresetsMain } from "./features/export-presets/main/export-presets-main";
import { registerExoStorageMain } from "./features/exo-storage/main/exo-storage-main";
import { registerBibliographyMain } from "./features/bibliography/main/bibliography-main";
import { registerManuscriptCountMain } from "./features/manuscript-count/main/project-count";
import { registerTutorialMain } from "./features/tutorial/main/tutorial-main";
import { registerLibraryIndexMain } from "./features/library-index/main/library-index-main";
import { registerReferenceViewMain } from "./features/reference-view/main/reference-view-main";
import { withRecordMemos } from "./features/library-index/main/builder";
import { registerKnowledgeMain } from "./features/knowledge/main/knowledge-main";
import { createModStateStore, electronModManagerUi, registerModManagerMain } from "./features/mod-manager/main/mod-manager-main";
import { createNdlocrEngine } from "./features/knowledge/main/ocr/ndlocr-engine";
import { commitShelfQuoteWithNativeLock } from "./shelf-native-write-lock";
import { DocumentHistory } from "./features/document-history/main/document-history";
import { registerDocumentHistoryMain } from "./features/document-history/main/document-history-main";
import { findDocumentHome } from "./features/document-history/main/document-home";
import { HistoryStore } from "./features/document-history/main/history-store";
import { registerQuoteCorrectionMain } from "./features/quote-correction/main/quote-correction-main";
import { registerShelfCaptureMain, ShelfCaptureTargetError, type ShelfCaptureTarget } from "./features/shelf-capture/main/shelf-capture-main";
import { correctShelfQuote, readCorrectableShelfQuote } from "./shelf-quote-correction";
import {
  COPY_WORKDESK_FILE_TO_PROJECT_CHANNEL,
  CREATE_WORKDESK_CHANNEL,
  CREATE_WORKDESK_FILE_CHANNEL,
  CREATE_WORKDESK_PROJECT_CHANNEL,
  OPEN_WORKDESK_CHANNEL,
  OPEN_WORKDESK_PROJECT_CHANNEL,
  REMOVE_WORKDESK_PROJECT_CHANNEL,
  REGISTER_WORKDESK_PROJECT_CHANNEL,
  RESTORE_WORKDESK_CHANNEL,
  RETURN_TO_WORKDESK_CHANNEL,
  SAVE_WORKDESK_CONTEXT_CHANNEL,
  createWorkdeskHandlers
} from "./workdesk-ipc";
import type { ExistingProjectRegistrationChoice } from "./workdesk-ipc";
import {
  WORKDESK_PROJECT_REGISTRATION_DIALOG_BUTTONS,
  workdeskProjectRegistrationChoice,
} from "./workdesk-registration-dialog";
import {
  SEARCH_PROJECT_MARKDOWN_CHANNEL,
  createProjectSearchHandlers
} from "./project-search-ipc";
import { ProjectAssetService } from "./project-assets";
import {
  IMPORT_DROPPED_IMAGE_CHANNEL,
  RESOLVE_PROJECT_ASSET_CHANNEL,
  createProjectAssetHandlers
} from "./project-assets-ipc";
import {
  OPEN_EXTERNAL_LINK_CHANNEL,
  OPEN_INTERNAL_LINK_CHANNEL,
  RESOLVE_INTERNAL_LINK_CHANNEL,
  createProjectLinkHandlers
} from "./project-link-ipc";
import {
  RESOLVE_SYNCED_BLOCK_DOCUMENT_CHANNEL,
  createSyncedBlockHandlers
} from "./synced-block-ipc";
import {
  OPEN_LIBRARY_CHANNEL,
  OPEN_MARKDOWN_CHANNEL,
  RESOLVE_QUOTATION_FOR_INSERT_CHANNEL,
  RESOLVE_REFERENCES_CHANNEL,
  SAVE_MARKDOWN_CHANNEL,
  SEARCH_LIBRARY_CHANNEL,
} from "./preload-api";
import {
  isSaveMarkdownRequest,
  type MarkdownFailure,
  type OpenMarkdownResult,
  type SaveMarkdownResult
} from "./markdown-ipc";
import { LibraryService } from "./library-service";
import { inspectFolderMarkers } from "./folder-identity";
import { createLibraryHandlers } from "./library-ipc";
import { createShelfHandlers, REFRESH_SHELF_CHANNEL, SEARCH_SHELF_CHANNEL } from "./shelf-ipc";
import { ConfiguredPrivateShelf, sameShelfRootPath } from "./configured-private-shelf";
import {
  createPrivateShelfChanger,
  inspectPrivateShelfCandidate,
  isRegisteredPrivateShelf,
  privateShelfChangeConfirmationText
} from "./private-shelf-change";
import {
  createRendererPrivateShelfHandlers,
  createReviewerShelfSettingsHandlers
} from "./private-shelf-settings-ipc";
import {
  CHANGE_PRIVATE_SHELF_CHANNEL,
  PRIVATE_SHELF_CHANGED_EVENT_CHANNEL,
  PRIVATE_SHELF_CHANGED_EVENT_VALUE,
  sanitizeDisplayName
} from "./private-shelf-status";
import { ShelfLocationRegistry } from "./shelf-location-registry";
import { resolveDesktopConfigurationPaths, type DesktopConfigurationPaths } from "./desktop-configuration";
import { createReviewerShelfSyncAdapter } from "./reviewer-shelf-sync";
import {
  describeReviewerApprovalMaterialization,
  describeReviewerApprovalMaterializationFailure,
  materializeApprovedReviewerRecords,
  type ReviewerApprovalMaterializationLog,
} from "./reviewer-approval-materializer";
import { createShelfBindingFileStore, removeShelfBindingFile, resolveShelfBindingStoragePaths, type ShelfBindingStoragePaths } from "./shelf-binding-store";
import { resolveReviewerShelfWriteCoordination } from "./reviewer-shelf-write-binding";
import { createNativePrivateDirectory, getNativeLocalAppDataPath, inspectNativePathSecurity } from "./shelf-native-mutex";
import {
  clearCollectorSaveDestination,
  collectorSaveDestinationConfirmationText,
  configureCollectorSaveDestination,
  type CollectorSaveDestinationDependencies,
} from "./collector-save-destination";
import {
  CLEAR_COLLECTOR_SAVE_DESTINATION_CHANNEL,
  CONFIGURE_COLLECTOR_SAVE_DESTINATION_CHANNEL,
  type CollectorSaveDestinationIpcResult,
} from "./collector-save-destination-ipc";
import { COLLECTOR_LINK_CHANNEL, type CollectorLinkResponse } from "./collector-link-ipc";
import { createCollectorLink, type CollectorLink } from "./collector-link";
import * as collectorLinkWindows from "./collector-link-windows";
import { createReferenceHandlers } from "./reference-ipc";
import { resolveShelfQuoteRefs } from "./shelf-resolution";
import { PackagedReviewerLaunchStrategy, ReviewerProcessManager, resolveReviewerJobCommand, UserDataReviewerWorkspaceLocator } from "./reviewer-process-manager";
import { createReviewerEmbeddedHost, isSafeReviewerViewBounds } from "./reviewer-embedded-view-host";
import {
  CLOSE_REVIEWER_VIEW_CHANNEL,
  OPEN_REVIEWER_VIEW_CHANNEL,
  REVIEWER_APPROVAL_NOTIFICATION_CHANNEL,
  REVIEWER_SHELF_CHANGE_CHANNEL,
  REVIEWER_SHELF_STATUS_CHANNEL,
  SET_REVIEWER_VIEW_BOUNDS_CHANNEL,
  ReviewerViewController
} from "./reviewer-view-controller";
import {
  RESOLVE_EXPORT_CHANNEL,
  WRITE_EXPORT_CHANNEL,
  createExportHandlers
} from "./export-ipc";
import { writePdfWithVivliostyle, writePdfWithVivliostyleEngine } from "./export-pdf";
import { writeDocxWithPandoc } from "./export-docx";
import {
  INVOKE_MOD_COMMAND_CHANNEL,
  LOAD_MODS_CHANNEL,
  MOD_CAPABILITY_REQUEST_CHANNEL,
  OPEN_MODS_FOLDER_CHANNEL,
  RELOAD_MODS_CHANNEL,
  RESPOND_MOD_CAPABILITY_CHANNEL,
  isModCapabilityResponseRequest,
  isModCommandRequest,
  type ModCapabilityResponse,
  type ModCapabilityResponseRequest
} from "./mod-ipc";
import { ModHost, type ModCapabilityRequest } from "./mod-host";
import {
  CREATE_REPOSITORY_CHANNEL,
  CREATE_REPOSITORY_HISTORY_CHANNEL,
  LIST_REPOSITORY_HISTORY_CHANNEL,
  OPEN_REPOSITORY_CHANNEL,
  OPEN_REPOSITORY_HISTORY_CHANNEL,
  OPEN_REPOSITORY_DOCUMENT_CHANNEL,
  USE_REPOSITORY_SHELF_CHANNEL,
  createRepositoryHandlers
} from "./repository-ipc";
import { LocalRepositoryService } from "./repository-service";
import { readIdentity as readRepositoryIdentity } from "./repository-local-history";
import { createSecureWebPreferences } from "./security";
import {
  parseQuotationSmokeMode,
  parseD5SmokeMode,
  parseExportSmokeMode,
  parseGSmokeMode,
  parseH5SmokeMode,
  parseHSmokeMode,
  parseProjectSmokeMode,
  parseRepositorySmokeMode,
  parseShelfSmokeMode,
  parseWritingSmokeMode,
  parseEditorSmokeMode,
  parseWorkspaceSmokeMode,
  parseWorkdeskPersistenceSmokeMode
} from "./smoke-mode";
import { runQuotationSmoke } from "./quotation-smoke";
import { runProjectRestoreSmoke, runProjectSmoke } from "./project-smoke";
import { runRepositorySmoke } from "./repository-smoke";
import { runShelfSmoke } from "./shelf-smoke";
import { runWorkspaceSmoke } from "./workspace-smoke";
import { runWritingSmoke } from "./writing-smoke";
import { runD5Smoke, runD5RestoreSmoke } from "./d5-smoke";
import { runExportSmoke } from "./export-smoke";
import { runGRestoreSmoke, runGSmoke } from "./g-smoke";
import { runHNavigationAcceptanceSmoke, runHSmoke } from "./h-smoke";
import { runH5Smoke } from "./h5-smoke";
import { runWorkdeskPersistenceSmoke } from "./workdesk-persistence-smoke";
import {
  LOAD_WORKSPACE_STATE_CHANNEL,
  SAVE_WORKSPACE_STATE_CHANNEL,
  createWorkspaceStateHandlers
} from "./workspace-state-ipc";
import { FileWorkspaceStateStore } from "./workspace-state-service";
import {
  AUTOSAVE_FLUSH_REQUEST_CHANNEL,
  AUTOSAVE_FLUSH_RESPONSE_CHANNEL,
  isAutosaveFlushResponseRequest,
  type AutosaveFlushResponseResult
} from "./autosave-ipc";
import { AutosaveShutdownCoordinator, WindowCloseFlushGuard } from "./autosave-shutdown";
import { establishApplicationIdentity, MAGINALIA_APPLICATION_NAME, MAGINALIA_APP_USER_MODEL_ID } from "./application-identity";
import { createFrameRestarter, mainFrameOptions, readMainFrameKind, type MainFrameKind } from "./features/exo-windows/main/window-frame";
import { createExoWindows } from "./features/exo-windows/main/exo-windows-main";
import { enforceE2EIsolationBeforeStartup } from "./e2e-isolation";
import { FirstRunCoordinator } from "./first-run-coordinator";
import { FirstRunJournalStore } from "./first-run-setup";
import { runFirstRunRestoreSmoke, runFirstRunSmoke } from "./first-run-smoke";
import { runSettingsSmoke } from "./settings-smoke";
import {
  createApplicationMenuTemplate,
  createApplicationMenuUpdateHandler,
  dispatchApplicationMenuCommand,
  UPDATE_APPLICATION_MENU_CHANNEL
} from "./application-menu";
import { resolveComponentsDirectory, resolvePackagedRuntimePaths } from "./packaged-runtime-paths";
import { openUserGuide, USER_GUIDE_URL } from "./user-guide";
import { ensureNdlocrConfiguration } from "./ndlocr-runtime-configuration";
import { OPEN_BUNDLED_MANUAL_CHANNEL } from "./manual-ipc";
import {
  FIRST_RUN_PROGRESS_CHANNEL,
  GET_FIRST_RUN_STATUS_CHANNEL,
  RUN_FIRST_RUN_SETUP_CHANNEL,
  isFirstRunChoices,
} from "./first-run-ipc";

// Test-only E2E isolation gate (#93). Inert unless MAGINALIA_E2E_ISOLATION_ROOT
// is set; otherwise it exits with code 78 before any Desktop side effect when a
// Desktop-controlled destination resolves outside the disposable test root.
const e2eIsolationState = enforceE2EIsolationBeforeStartup(app);

// Set a product-stable Electron identity before resolving any local stores.
// Retain the profile Electron selected before this upgrade so existing state
// is not silently moved to a new MAGINALIA-named directory.
const applicationIdentity = establishApplicationIdentity(app);
const userDataPath = applicationIdentity.userDataPath;
if (process.platform === "win32") app.setAppUserModelId(MAGINALIA_APP_USER_MODEL_ID);
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  // Do not construct services, register IPC, or touch app state in a second
  // process. The first process remains the sole owner of the app data root.
  app.quit();
} else {
const quickSmokeMode = process.argv.includes("--smoke");
const brandProgressSmoke = process.argv.includes("--brand-progress-smoke");
const firstRunSmoke = process.argv.includes("--first-run-smoke");
const firstRunRestoreSmoke = process.argv.includes("--first-run-restore-smoke");
const settingsSmokeRequested = process.argv.includes("--smoke-settings") || process.argv.includes("--smoke-settings-restore");
const settingsSmokeRestore = process.argv.includes("--smoke-settings-restore");
const writingSmoke = parseWritingSmokeMode(process.argv);
const editorSmoke = parseEditorSmokeMode(process.argv);
const workspaceSmoke = parseWorkspaceSmokeMode(process.argv);
const quotationSmoke = parseQuotationSmokeMode(process.argv);
const projectSmoke = parseProjectSmokeMode(process.argv);
const repositorySmoke = parseRepositorySmokeMode(process.argv);
const shelfSmoke = parseShelfSmokeMode(process.argv);
const d5Smoke = parseD5SmokeMode(process.argv);
const exportSmoke = parseExportSmokeMode(process.argv);
const gSmoke = parseGSmokeMode(process.argv);
const hSmoke = parseHSmokeMode(process.argv);
const h5Smoke = parseH5SmokeMode(process.argv);
const workdeskPersistenceSmoke = parseWorkdeskPersistenceSmokeMode(process.argv);
let workdeskPersistencePickerInvocationCount = 0;
let hSmokePickerInvocationCount = 0;
let hSmokeProjectPickerInvocationCount = 0;
let hSmokeRegistrationPromptInvocationCount = 0;
let hSmokeWorkdeskRoot: string | null = hSmoke.acceptance ? hSmoke.rootPath ?? null : null;
let hSmokeProjectRoot: string | null = hSmoke.acceptance ? hSmoke.projectRootPath ?? null : null;
const hSmokeProjectRoots: string[] = [];
const smokeMode = quickSmokeMode
  || editorSmoke.requested
  || settingsSmokeRequested
  || writingSmoke.requested
  || workspaceSmoke.requested
  || quotationSmoke.requested
  || projectSmoke.requested
  || repositorySmoke.requested
  || shelfSmoke.requested
  || d5Smoke.requested
  || exportSmoke.requested
  || gSmoke.requested
  || hSmoke.requested
  || h5Smoke.requested
  || workdeskPersistenceSmoke.requested
  || brandProgressSmoke
  || firstRunSmoke
  || firstRunRestoreSmoke;
// Earlier states of every document (#64), in the app's own folder on this PC: never in a Project, never sent anywhere.
const documentHistoryStore = new HistoryStore({ root: path.join(userDataPath, "document-history"), findHome: findDocumentHome });
const documentHistory = new DocumentHistory(documentHistoryStore);
const markdownFileService = new MarkdownFileService(documentHistory);
const workspaceStateStore = new FileWorkspaceStateStore(path.join(userDataPath, "workspace-state.json"));
const workspaceStateHandlers = createWorkspaceStateHandlers({
  load: () => workspaceStateStore.load(),
  save: (state) => workspaceStateStore.save(state)
});
const documentWorkspaceService = new DocumentWorkspaceService();
const projectPathStore = new FileProjectPathStore(path.join(userDataPath, "last-project.json"));
const projectService = new ProjectService(
  documentWorkspaceService,
  markdownFileService,
  projectPathStore
);
const projectAssetService = new ProjectAssetService(documentWorkspaceService);
const libraryService = new LibraryService();
let desktopConfigurationPaths: DesktopConfigurationPaths | undefined;
let shelfBindingStoragePaths: ShelfBindingStoragePaths | undefined;
let shelfBindingStore: ReturnType<typeof createShelfBindingFileStore> | undefined;
function getDesktopConfigurationPaths(): DesktopConfigurationPaths {
  // Electron chooses userData; resolving lazily ensures that path is final and
  // avoids accidentally binding Shelf discovery to bootstrap cwd/state.
  desktopConfigurationPaths ??= resolveDesktopConfigurationPaths(userDataPath);
  return desktopConfigurationPaths;
}

function getShelfBindingStorage(): {
  readonly paths: ShelfBindingStoragePaths;
  readonly store: ReturnType<typeof createShelfBindingFileStore>;
} {
  shelfBindingStoragePaths ??= resolveShelfBindingStoragePaths(getNativeLocalAppDataPath());
  // Missing integration directories are created with a protected current-user /
  // SYSTEM / Administrators DACL so the Collector ACL check can pass even when the
  // inherited LocalAppData ACL grants other principals write access.
  shelfBindingStore ??= createShelfBindingFileStore(shelfBindingStoragePaths.bindingDirectory, {
    createDirectory: async (directory) => { createNativePrivateDirectory(directory); },
  });
  return { paths: shelfBindingStoragePaths, store: shelfBindingStore };
}

let collectorSaveDestinationBusy = false;

/** Owner of an OS dialog: the exo child window the person is in, else the main window. */
function dialogOwner(): BrowserWindow | null {
  const owner = (exoWindows.focusedChild() as BrowserWindow | null) ?? mainWindow;
  return owner === null || owner.isDestroyed() ? null : owner;
}

async function showCollectorSaveDestinationDialog(options: MessageBoxOptions) {
  const owner = dialogOwner();
  return owner === null
    ? dialog.showMessageBox(options)
    : dialog.showMessageBox(owner, options);
}

/** Runs one Collector save-destination command; dialogs are owned by the main process. */
async function runCollectorSaveDestinationCommand(
  command: (dependencies: CollectorSaveDestinationDependencies) => Promise<CollectorSaveDestinationIpcResult>,
): Promise<CollectorSaveDestinationIpcResult> {
  if (collectorSaveDestinationBusy) return { kind: "busy" };
  collectorSaveDestinationBusy = true;
  try {
    let storage: ReturnType<typeof getShelfBindingStorage>;
    try {
      storage = getShelfBindingStorage();
    } catch {
      await showCollectorSaveDestinationDialog({
        type: "error",
        title: "Collector の保存先",
        message: "Collector 連携の設定場所を確認できません。",
        detail: "Windows のユーザー用ローカルアプリデータフォルダーを確認できませんでした。Collector の保存先の設定は変更されていません。",
        noLink: true,
      });
      return { kind: "error" };
    }
    return await command({
      shelfLocationPath: getDesktopConfigurationPaths().shelfLocationPath,
      storagePaths: storage.paths,
      store: storage.store,
      inspectPathSecurity: inspectNativePathSecurity,
      removeBinding: () => removeShelfBindingFile(storage.paths.bindingDirectory),
      confirm: async (request) => {
        const text = collectorSaveDestinationConfirmationText(request);
        const result = await showCollectorSaveDestinationDialog({
          type: "question",
          title: text.title,
          message: text.message,
          detail: text.detail,
          buttons: [text.confirmLabel, "キャンセル"],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });
        return result.response === 0;
      },
      notify: async (notice) => {
        await showCollectorSaveDestinationDialog({
          type: notice.type,
          title: "Collector の保存先",
          message: notice.message,
          ...(notice.detail === undefined ? {} : { detail: notice.detail }),
          noLink: true,
        });
      },
    });
  } catch {
    return { kind: "error" };
  } finally {
    collectorSaveDestinationBusy = false;
  }
}

// ----- Collector link (Collector shrink K1) ---------------------------------------------------
// The installer registers the Collector Host; the app only reads the state and helps the user load
// the extension. The renderer sends enumerated intents; no path crosses IPC.
let collectorLink: CollectorLink | undefined;
function getCollectorLink(): CollectorLink {
  collectorLink ??= createCollectorLink({
    installed: process.platform === "win32" && app.isPackaged,
    platform: process.platform,
    resourcesPath: process.resourcesPath,
    localAppDataPath: () => getNativeLocalAppDataPath(),
    readRegistryDefault: collectorLinkWindows.readRegistryDefault,
    browserRegistered: collectorLinkWindows.browserRegistered,
    launchBrowser: collectorLinkWindows.launchBrowser,
    readSmallFile: collectorLinkWindows.readSmallFile,
    directoryExists: collectorLinkWindows.directoryExists,
    copyText: (text) => clipboard.writeText(text),
    openFolder: async (folder) => (await shell.openPath(folder)) === "",
  });
  return collectorLink;
}

async function handleCollectorLinkRequest(event: IpcMainInvokeEvent, value: unknown, ...args: readonly unknown[]): Promise<CollectorLinkResponse> {
  if (args.length !== 0 || !isLiveMainWindowSender(event.sender)) return { kind: "invalid-request" };
  return getCollectorLink().handle(value);
}

let configuredPrivateShelf: ConfiguredPrivateShelf | undefined;
function getConfiguredPrivateShelf(): ConfiguredPrivateShelf {
  configuredPrivateShelf ??= new ConfiguredPrivateShelf(
    new ShelfLocationRegistry(getDesktopConfigurationPaths().shelfLocationPath),
    libraryService,
  );
  return configuredPrivateShelf;
}

async function getActivePrivateShelfForDesktop(owner: object) {
  const configured = getConfiguredPrivateShelf();
  const active = await configured.getActive(owner);
  if (active.kind !== "error" || !await configured.isPrivateShelfUnconfigured()) return active;

  // This is intentionally a one-purpose recovery path, not a Settings UI.
  // It runs only after a user invokes the normal Shelf flow and only when the
  // explicit registry says its Private Shelf is null.
  let selection: OpenDialogReturnValue;
  try {
    const options: OpenDialogOptions = { title: "Choose Private Shelf", properties: ["openDirectory"] };
    const parent = dialogOwner();
    selection = parent === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(parent, options);
  } catch {
    return active;
  }
  if (selection.canceled || selection.filePaths.length !== 1) return active;
  return configured.configureAndOpen(owner, selection.filePaths[0]);
}

async function getReviewerShelfWriteCoordination(shelfRoot: string) {
  const owner = mainWindow?.webContents;
  if (owner === undefined || owner.isDestroyed()) throw new Error("The Desktop window is unavailable.");
  const active = await getConfiguredPrivateShelf().getActive(owner);
  if (active.kind !== "private-shelf" || active.folderIdentityRecovery !== undefined) {
    throw new Error("The configured Private Shelf identity cannot be verified.");
  }
  const configurationPath = getDesktopConfigurationPaths().shelfLocationPath;
  const location = await new ShelfLocationRegistry(configurationPath).load();
  if (location.kind !== "loaded" || typeof location.config.privateShelf.registry !== "string") {
    throw new Error("The configured Private Shelf location cannot be read.");
  }
  const privateShelfLocator = location.config.privateShelf.registry;
  let canonicalConfiguredRoot: string;
  let canonicalRequestedRoot: string;
  try {
    [canonicalConfiguredRoot, canonicalRequestedRoot] = await Promise.all([
      realpath(privateShelfLocator),
      realpath(shelfRoot),
    ]);
  } catch {
    throw new Error("The configured Private Shelf is unavailable.");
  }
  // Same comparator as ConfiguredPrivateShelf.getActive (case-insensitive on Windows).
  if (!sameShelfRootPath(canonicalConfiguredRoot, active.canonicalRoot)
    || !sameShelfRootPath(canonicalRequestedRoot, active.canonicalRoot)) {
    throw new Error("The configured Private Shelf changed before Reviewer materialization.");
  }
  const markerInspection = await inspectFolderMarkers(active.canonicalRoot);
  if (markerInspection.kind !== "valid" || markerInspection.marker.type !== "shelf"
    || (active.folderIdentityId !== undefined && active.folderIdentityId.toLowerCase() !== markerInspection.marker.id.toLowerCase())) {
    throw new Error("The configured Private Shelf marker is missing, conflicting, or changed.");
  }

  const storage = getShelfBindingStorage();
  const context = {
    shelfName: active.library.displayName,
    shelfRoot: active.canonicalRoot,
    shelfLocationPath: configurationPath,
    privateShelfLocator,
    typedMarker: markerInspection.marker,
  };
  return resolveReviewerShelfWriteCoordination({
    storagePaths: storage.paths,
    store: storage.store,
    context,
    confirmRebind: async (reason, shelf) => {
      // Text only: the binding validation and the rebind semantics are unchanged.
      const detail = reason === "binding-missing"
        ? "選んだ Private Shelf を、Reviewer の書き込みと Windows 上の共有の調整のために、MAGINALIA が記憶します。Shelf のファイルと識別マーカーは変更しません。"
        : "設定されている Shelf の場所または識別情報が、保存されている接続と異なります。この Shelf を確認し直すと、MAGINALIA の接続情報を更新します。Shelf のファイルと識別マーカーは変更しません。";
      const options: MessageBoxOptions = {
        type: "question",
        title: "Private Shelf の接続の確認",
        message: `Reviewer の書き込み先を「${sanitizeDisplayName(shelf.shelfName) || "（名前なし）"}」にしますか？`,
        detail,
        buttons: ["この Shelf にする", "キャンセル"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      const owner = dialogOwner();
      const result = owner === null
        ? await dialog.showMessageBox(options)
        : await dialog.showMessageBox(owner, options);
      return result.response === 0;
    },
    reloadConfiguration: async () => {
      const latest = await new ShelfLocationRegistry(configurationPath).load();
      return latest.kind === "loaded" ? latest.config.privateShelf.registry : null;
    },
    reloadTypedMarker: async () => {
      const latest = await inspectFolderMarkers(active.canonicalRoot).catch(() => undefined);
      return latest?.kind === "valid" && latest.marker.type === "shelf" ? latest.marker : null;
    },
  });
}

// ----- Private Shelf registry settings (confirm / change) -----------------------------------
// One main-process implementation behind the Command Registry command and the Reviewer
// settings dialog. The folder path comes only from the native picker below; the registry is
// written by ConfiguredPrivateShelf.configureAndOpen after a native confirmation.
function getLiveMainWindowWebContents(): WebContents | undefined {
  const owner = mainWindow?.webContents;
  return owner === undefined || owner.isDestroyed() ? undefined : owner;
}

async function showPrivateShelfSettingsDialog(options: MessageBoxOptions) {
  const owner = dialogOwner();
  return owner === null
    ? dialog.showMessageBox(options)
    : dialog.showMessageBox(owner, options);
}

const changePrivateShelf = createPrivateShelfChanger({
  getOwner: getLiveMainWindowWebContents,
  pickFolder: () => {
    const options: OpenDialogOptions = { title: "登録する Shelf のフォルダーを選択", properties: ["openDirectory"] };
    const owner = dialogOwner();
    return owner === null
      ? dialog.showOpenDialog(options)
      : dialog.showOpenDialog(owner, options);
  },
  inspectCandidate: inspectPrivateShelfCandidate,
  isRegisteredPrivateShelf,
  getStatus: (owner) => getConfiguredPrivateShelf().getPrivateShelfStatus(owner),
  confirm: async (request) => {
    const text = privateShelfChangeConfirmationText(request);
    const result = await showPrivateShelfSettingsDialog({
      type: "question",
      title: text.title,
      message: text.message,
      detail: text.detail,
      buttons: [text.confirmLabel, text.cancelLabel],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    return result.response === 0;
  },
  notify: async (notice) => {
    await showPrivateShelfSettingsDialog({
      type: notice.type,
      title: "Shelf の変更",
      message: notice.message,
      detail: notice.detail,
      noLink: true,
    });
  },
  apply: (owner, folder) => getConfiguredPrivateShelf().configureAndOpen(owner, folder),
  settle: async (owner, changed) => {
    // Re-align the owner's snapshot with the registry (a no-op after a clean change), then tell the
    // Desktop renderer to reload its Shelf view; it does not poll.
    await getConfiguredPrivateShelf().getActive(owner);
    if (changed) {
      const window = mainWindow;
      if (window !== null && !window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(PRIVATE_SHELF_CHANGED_EVENT_CHANNEL, PRIVATE_SHELF_CHANGED_EVENT_VALUE);
      }
    }
  },
  // Used only when apply opened something other than the confirmed Shelf: write the old registry back.
  restore: async (owner, previousRegistry) => {
    await getConfiguredPrivateShelf().configureAndOpen(owner, previousRegistry);
  },
  // Outcome code only: a path must never reach the log.
  log: (outcome) => console.info(`MAGINALIA_SHELF_CHANGE ${JSON.stringify({ outcome })}`),
});
const rendererPrivateShelfHandlers = createRendererPrivateShelfHandlers({
  isMainWindowSender: isLiveMainWindowSender,
  change: changePrivateShelf,
});
const reviewerShelfSettingsHandlers = createReviewerShelfSettingsHandlers({
  ownsReviewerWebContents: (sender) => getReviewerViewController().ownsWebContents(sender),
  // Defense in depth: the request must come from the Reviewer view's top frame, not a child frame.
  isOwnedReviewerFrame: (event) => {
    const { senderFrame, sender } = event as unknown as IpcMainInvokeEvent;
    return senderFrame != null && senderFrame === (sender as WebContents).mainFrame;
  },
  getStatus: async () => {
    const owner = getLiveMainWindowWebContents();
    return owner === undefined ? { state: "unavailable" } : getConfiguredPrivateShelf().getPrivateShelfStatus(owner);
  },
  change: changePrivateShelf,
});

// The main process is the only owner of the Reviewer process, workspace, and
// loopback origin.  It is deliberately lazy: ordinary Project/Workdesk work
// never needs a Python runtime merely to open MAGINALIA.
let reviewerProcessManager: ReviewerProcessManager | undefined;
function getReviewerProcessManager(): ReviewerProcessManager {
  const packagedRuntime = app.isPackaged ? resolvePackagedRuntimePaths(process.resourcesPath) : null;
  reviewerProcessManager ??= new ReviewerProcessManager({
    ...(packagedRuntime === null ? {} : {
      launchStrategy: new PackagedReviewerLaunchStrategy(packagedRuntime.reviewerExecutable),
      contractsDir: packagedRuntime.contractsDirectory,
    }),
    workspaceLocator: new UserDataReviewerWorkspaceLocator(userDataPath),
    // Reviewer keeps its existing explicit CLI/config boundary. The Desktop
    // supplies the deterministic, absolute application configuration path.
    ndlocrConfigPath: getDesktopConfigurationPaths().ndlocrConfigPath,
    // Normal Desktop operation never adopts a renderer- or developer-selected
    // endpoint. The two pre-existing deterministic Electron smoke harnesses
    // are the sole exception: their process command line explicitly selects
    // a local fixture server, and this is never exposed to product renderers.
    envOverrideUrl: (shelfSmoke.requested || exportSmoke.requested)
      ? (process.env.MAGINALIA_REVIEWER_BASE_URL ?? "")
      : ""
  });
  return reviewerProcessManager;
}

async function getManagedReviewerBaseUrl(): Promise<string> {
  return (await getReviewerProcessManager().ensureReady()).href;
}

// A Reviewer window is deliberately separate from DocumentSession/tabs. Its
// preload reports approval only; the manager supplies the loopback origin.
let reviewerViewController: ReviewerViewController | undefined;
let reviewerWebContentsForH5Smoke: WebContents | undefined;
function getReviewerViewController(): ReviewerViewController {
  reviewerViewController ??= new ReviewerViewController({
    getManagedReviewerBaseUrl,
    hostFactory: {
      create: (windowId) => createReviewerEmbeddedHostForMain(windowId)
    }
  });
  return reviewerViewController;
}

/**
 * Mount the Reviewer as one bounded central service View inside the existing
 * Workbench window. It never becomes a BrowserWindow or DocumentSession.
 */
function createReviewerEmbeddedHostForMain(windowId?: string) {
  // `childById` only knows the exo windows this process opened.
  const owner = windowId === undefined ? mainWindow : exoWindows.childById(windowId) as BrowserWindow | null;
  if (owner === null || owner.isDestroyed()) throw new Error("No Workbench window is available.");
  return createReviewerEmbeddedHost<WebContentsView>(owner, () => {
    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: path.join(__dirname, "reviewer-preload.js")
      }
    });
    reviewerWebContentsForH5Smoke = view.webContents;
    return view;
  });
}
const workdeskPathStorePath = path.join(userDataPath, "workdesk-paths.json");
const workdeskPathStore = new FileWorkdeskPathStore(workdeskPathStorePath);
const workdeskService = new WorkdeskService(workdeskPathStore);
const firstRunJournal = new FirstRunJournalStore(path.join(userDataPath, "first-run-setup.json"));
let firstRunOnLaunch = false;

function getTutorialResourceRoot(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "tutorial-sample")
    : path.resolve(__dirname, "..", "..", "..", "..", "Tutorial_sample_setup");
}

function createFirstRunCoordinator(owner: WebContents): FirstRunCoordinator {
  const defaultWorkdeskRoot = path.join(app.getPath("documents"), "MAGINALIA", "Workdesk");
  const defaultShelfRoot = path.join(app.getPath("documents"), "MAGINALIA", "Private Shelf");
  return new FirstRunCoordinator({
    journal: firstRunJournal,
    workdesks: workdeskService,
    libraries: libraryService,
    shelfLocations: new ShelfLocationRegistry(getDesktopConfigurationPaths().shelfLocationPath),
    tutorialRoot: getTutorialResourceRoot(),
    downloadsRoot: firstRunSmoke && process.env.MAGINALIA_FIRST_RUN_SMOKE_DOWNLOADS
      ? process.env.MAGINALIA_FIRST_RUN_SMOKE_DOWNLOADS
      : app.getPath("downloads"),
    defaultWorkdeskRoot,
    defaultShelfRoot,
    pickFolder: async (title, defaultPath) => {
      if (firstRunSmoke) {
        if (title.includes("Research Table")) return process.env.MAGINALIA_FIRST_RUN_SMOKE_WORKDESK;
        if (title.includes("Shelf")) return process.env.MAGINALIA_FIRST_RUN_SMOKE_SHELF;
      }
      const options = { title, defaultPath, properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
      const window = BrowserWindow.fromWebContents(owner);
      const selection = window === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(window, options);
      return selection.canceled || selection.filePaths.length !== 1 ? undefined : selection.filePaths[0];
    },
    confirmAdoption: async (kind, folderName) => {
      const isWorkdesk = kind === "workdesk";
      const options: MessageBoxOptions = {
        type: "warning",
        title: "管理情報を作成しますか",
        message: `「${folderName}」を${isWorkdesk ? "Research Table" : "Private Shelf"}として使いますか？`,
        detail: isWorkdesk
          ? "この場所には、利用できる管理情報がありません。新しい管理情報を追加します。ファイルはそのまま残りますが、以前のProject登録や前回の作業場所とはつながらない可能性があります。"
          : "Shelfの記録を読み取れます。新しい管理情報だけを追加します。引用や書籍の記録、画像はそのまま残ります。",
        buttons: ["管理情報を作成して続ける", "別の場所を選ぶ"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      const window = BrowserWindow.fromWebContents(owner);
      const response = window === null
        ? await dialog.showMessageBox(options)
        : await dialog.showMessageBox(window, options);
      return response.response === 0;
    },
    onProgress: (message) => {
      if (!owner.isDestroyed()) owner.send(FIRST_RUN_PROGRESS_CHANNEL, { message });
    },
    onError: (error) => console.error("MAGINALIA_FIRST_RUN_SETUP_FAILED", error),
  });
}

async function shouldOpenFirstRunSetup(): Promise<boolean> {
  if (firstRunSmoke) return true;
  if (smokeMode) return false;
  const journal = await firstRunJournal.load();
  if (journal?.stage === "complete") return false;
  if (journal !== undefined) return true;
  try {
    const saved = await workdeskPathStore.loadForRestore();
    if (saved?.primaryWorkdesk) return false;
  } catch {
    // Preserve damaged app-local state and leave the existing recovery path available.
    return false;
  }
  return true;
}
const repositoryService = new LocalRepositoryService({
  // Repository History asks only the main-process Workdesk coordinator for
  // validated direct-child boundaries; renderer paths never become ignores.
  workdeskHistoryExclusionResolver: (root, identity) => workdeskService.historyExcludedChildDirectories(root, identity),
});
const documentWorkspaceHandlers = createDocumentWorkspaceHandlers({
  pickDocumentFolder: async () => {
    if (workspaceSmoke.requested || quotationSmoke.requested || shelfSmoke.requested || d5Smoke.requested) {
      const rootPath = workspaceSmoke.requested
        ? workspaceSmoke.rootPath
        : quotationSmoke.requested
          ? quotationSmoke.documentRoot
          : shelfSmoke.requested
            ? shelfSmoke.rootPath
            : d5Smoke.rootPath;
      return {
        canceled: false,
        filePaths: rootPath ? [rootPath] : []
      };
    }
    return dialog.showOpenDialog({
      title: "Open Document",
      properties: ["openDirectory"]
    });
  },
  openDocumentRoot: (owner, rootPath) => documentWorkspaceService.openForOwner(owner, rootPath),
  resolveManuscriptPath: (owner, documentId, manuscriptId) =>
    documentWorkspaceService.resolveManuscriptPath(owner, documentId, manuscriptId),
  openMarkdown: (owner, filePath) => markdownFileService.openForOwner(owner, filePath)
});
/** Workdesk child Projects are independent authorities, never loose Explorer entries. */
async function explorerExcludedRelativeRoots(owner: object, documentId: string): Promise<readonly string[]> {
  const root = await documentWorkspaceService.resolveDocumentRoot(owner, documentId);
  if (root.kind !== "resolved") return [];
  try {
    await workdeskService.open(root.canonicalRoot);
    return ["projects"];
  } catch {
    return [];
  }
}

async function isPermittedExplorerFolder(owner: object, documentId: string, parentEntryId: string | null): Promise<boolean> {
  if (parentEntryId === null) return true;
  const listed = await documentWorkspaceService.listExplorerForOwner(
    owner,
    documentId,
    await explorerExcludedRelativeRoots(owner, documentId)
  );
  return listed.kind === "listed" && listed.entries.some((entry) => entry.entryId === parentEntryId && entry.kind === "folder");
}

const explorerHandlers = createExplorerHandlers({
  listExplorer: async (owner, documentId) =>
    documentWorkspaceService.listExplorerForOwner(owner, documentId, await explorerExcludedRelativeRoots(owner, documentId)),
  createFolder: async (owner, documentId, parentEntryId, name) => {
    if (!await isPermittedExplorerFolder(owner, documentId, parentEntryId)) {
      return { kind: "error" as const, code: "explorer-entry-unavailable" as const, message: "Choose a folder in the Explorer." };
    }
    return documentWorkspaceService.createFolderForOwner(owner, documentId, parentEntryId, name, await explorerExcludedRelativeRoots(owner, documentId));
  },
  deleteFile: async (owner, documentId, entryId) => {
    const resolved = await documentWorkspaceService.resolveExplorerEntryPath(
      owner,
      documentId,
      entryId,
      await explorerExcludedRelativeRoots(owner, documentId)
    );
    if (resolved.kind !== "resolved") return resolved;
    // Stop saves into the item first (running ones finish), so an autosave cannot
    // recreate the file after it went to the Recycle Bin.
    const detached = await markdownFileService.detachSessionsUnder(owner, resolved.canonicalPath);
    try {
      await shell.trashItem(resolved.canonicalPath);
    } catch {
      markdownFileService.reattachSessions(detached);
      return { kind: "error" as const, code: "explorer-entry-unavailable" as const, message: "The item could not be moved to the Recycle Bin. It was not deleted." };
    }
    return { kind: "deleted" as const, entryId, refreshed: await explorerRefreshedFiles(owner, documentId) };
  },
  moveEntry: async (owner, request) => {
    const excluded = await explorerExcludedRelativeRoots(owner, request.documentId);
    // Sessions of files at the old place are retired before the rename (running
    // saves finish first). The renderer reopens moved tabs under the new name;
    // a later file created at the old path then opens with its own content.
    const source = await documentWorkspaceService.resolveExplorerEntryPath(owner, request.documentId, request.entryId, excluded);
    const detached = source.kind === "resolved"
      ? await markdownFileService.detachSessionsUnder(owner, source.canonicalPath)
      : undefined;
    const sourceKey = source.kind === "resolved" ? await sessionKeyForPath(source.canonicalPath) : null;
    const moved = await documentWorkspaceService.moveExplorerEntryForOwner(
      owner,
      request.documentId,
      request.entryId,
      request.parentEntryId,
      request.name,
      excluded
    );
    if (moved.kind !== "moved" || moved.previousRelativeName === moved.entry.relativeName) {
      if (detached !== undefined) markdownFileService.reattachSessions(detached);
    }
    if (moved.kind !== "moved") return moved;
    const changed = moved.previousRelativeName !== moved.entry.relativeName;
    if (changed && source.kind === "resolved" && sourceKey !== null) {
      const root = path.resolve(source.canonicalPath, ...moved.previousRelativeName.split("/").map(() => ".."));
      await documentHistory.moved(sourceKey, await sessionKeyForPath(path.join(root, moved.entry.relativeName)));
    }
    const referencingFileCount = changed && moved.entry.kind !== "file"
      ? await projectService.countPathReferencesForOwner(owner, request.documentId, moved.previousRelativeName, moved.entry.kind === "folder").catch(() => 0)
      : 0;
    return { ...moved, refreshed: await explorerRefreshedFiles(owner, request.documentId), referencingFileCount };
  }
});

async function explorerRefreshedFiles(owner: object, documentId: string): Promise<ExplorerRefreshedFiles | null> {
  try {
    const refreshed = await projectService.refreshFilesForOwner(owner, documentId);
    if (refreshed.kind !== "opened") return null;
    // The Research Table's own list never holds the documents of the Projects kept under it.
    const excluded = await explorerExcludedRelativeRoots(owner, documentId);
    return { files: refreshed.files.filter((file) => !isExcludedRelativeName(file.displayName, excluded)) };
  } catch {
    return null;
  }
}
const projectHandlers = createProjectHandlers({
  pickProjectFolder: () => ((projectSmoke.requested && !projectSmoke.restore)
      || shelfSmoke.requested
      || (d5Smoke.requested && !d5Smoke.restore)
      || exportSmoke.requested
      || gSmoke.requested)
    ? Promise.resolve({
      canceled: false,
      filePaths: projectSmoke.requested && !projectSmoke.restore
        ? projectSmoke.rootPath ? [projectSmoke.rootPath] : []
        : shelfSmoke.requested
          ? shelfSmoke.rootPath ? [shelfSmoke.rootPath] : []
          : d5Smoke.requested
            ? d5Smoke.rootPath ? [d5Smoke.rootPath] : []
            : exportSmoke.requested
              ? exportSmoke.rootPath ? [exportSmoke.rootPath] : []
              : gSmoke.rootPath ? [gSmoke.rootPath] : []
    })
    : dialog.showOpenDialog({
      title: "Open Project",
      properties: ["openDirectory"]
    }),
  pickProjectParent: () => dialog.showOpenDialog({
      title: "Choose a folder for the new Project",
      properties: ["openDirectory"]
    }),
  openProjectRoot: (owner, rootPath) => projectService.openForOwner(owner, rootPath),
  createProject: (owner, parentPath, title) => projectService.createForOwner(owner, parentPath, title),
  restoreProject: (owner) => projectService.restoreForOwner(owner),
  openProjectFile: (owner, projectId, fileId) => projectService.openFileForOwner(owner, projectId, fileId),
  createProjectFile: (owner, request) => projectService.createFileForOwner(
    owner,
    request.projectId,
    request.fileName,
    request.title,
    request.documentType,
    request.parentEntryId ?? null
  )
});
const workdeskHandlers = createWorkdeskHandlers({
  pickWorkdeskFolder: () => {
    if (workdeskPersistenceSmoke.requested) {
      workdeskPersistencePickerInvocationCount += 1;
      const rootPath = workdeskPersistenceSmoke.rootPath;
      return Promise.resolve(workdeskPersistenceSmoke.restore !== true && rootPath
        ? { canceled: false, filePaths: [rootPath] }
        : { canceled: true, filePaths: [] });
    }
    if (hSmoke.requested) {
      hSmokePickerInvocationCount += 1;
      const rootPath = hSmokeWorkdeskRoot ?? hSmoke.rootPath;
      return Promise.resolve({ canceled: false, filePaths: rootPath ? [rootPath] : [] });
    }
    return dialog.showOpenDialog({
      title: "Open Research Table",
      properties: ["openDirectory"]
    });
  },
  pickWorkdeskParent: () => hSmoke.requested && !hSmoke.restore
    ? Promise.resolve({ canceled: false, filePaths: hSmoke.rootPath ? [hSmoke.rootPath] : [] })
    : dialog.showOpenDialog({
    title: "Choose a folder for the new Research Table",
    properties: ["openDirectory"]
  }),
  pickExistingProjectFolder: () => {
    if (hSmoke.requested) {
      hSmokeProjectPickerInvocationCount += 1;
      const rootPath = hSmokeProjectRoots[hSmokeProjectPickerInvocationCount - 1] ?? hSmokeProjectRoot;
      return Promise.resolve({
        canceled: !rootPath,
        filePaths: rootPath ? [rootPath] : [],
      });
    }
    return dialog.showOpenDialog({
      title: "Add existing Project",
      properties: ["openDirectory"]
    });
  },
  confirmAdoptWorkdesk: async () => {
    const options: MessageBoxOptions = {
      type: "warning",
      title: "Use this folder as a Research Table?",
      message: "This folder is not set up as a Research Table yet.",
      detail: "MAGINALIA will add only the Research Table identity marker. If no reusable legacy identity exists, it will assign a new identity that will not reconnect the former Research Table's Project links, registrations, or saved context. To recover that identity, cancel and restore its original marker. Existing files and Git state will remain unchanged.",
      buttons: ["Use this folder", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const parent = dialogOwner();
    const response = parent === null
      ? await dialog.showMessageBox(options)
      : await dialog.showMessageBox(parent, options);
    return response.response === 0;
  },
  confirmRegisterExistingProject: async (): Promise<ExistingProjectRegistrationChoice> => {
    if (hSmoke.requested) {
      hSmokeRegistrationPromptInvocationCount += 1;
      if (hSmokeRegistrationPromptInvocationCount === 2) return "cancel";
      if (hSmokeRegistrationPromptInvocationCount === 3) return "open-without-registration";
      return "register";
    }
    const options: MessageBoxOptions = {
      type: "question",
      title: "Research TableにProjectを追加",
      message: "このプロジェクトをResearch Tableに登録しますか？",
      detail: "「はい」は登録して開きます。「いいえ」はResearch Tableに戻ります。「登録せずに開く」は一覧に登録せず、このProjectだけを開きます。",
      buttons: [...WORKDESK_PROJECT_REGISTRATION_DIALOG_BUTTONS],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    };
    const parent = dialogOwner();
    const response = parent === null
      ? await dialog.showMessageBox(options)
      : await dialog.showMessageBox(parent, options);
    return workdeskProjectRegistrationChoice(response.response);
  },
  confirmOpenUnlinkedProject: async (): Promise<boolean> => {
    const options: MessageBoxOptions = {
      type: "question",
      title: "Projectを開く",
      message: "このプロジェクトは、どのResearch Tableにも属していません。",
      detail: "一覧に登録せず、このProjectだけを開きます。Projectのファイルは変わりません。",
      buttons: ["開く", "キャンセル"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    };
    const parent = dialogOwner();
    const response = parent === null
      ? await dialog.showMessageBox(options)
      : await dialog.showMessageBox(parent, options);
    return response.response === 0;
  },
  service: workdeskService,
  projects: projectService,
  isPermittedWorkdeskFolder: isPermittedExplorerFolder
});
const projectLinkHandlers = createProjectLinkHandlers({
  resolveInternalLink: (owner, projectId, target) => projectService.resolveInternalLinkForOwner(owner, projectId, target),
  openInternalLink: (owner, projectId, fileId) => projectService.openInternalLinkedFileForOwner(owner, projectId, fileId),
  openExternal: async (url) => {
    await shell.openExternal(url, { activate: true });
  }
});
const syncedBlockHandlers = createSyncedBlockHandlers({
  resolveSyncedBlockDocument: (owner, projectId, target) => projectService.resolveSyncedDocumentForOwner(owner, projectId, target),
});
const projectSearchHandlers = createProjectSearchHandlers({
  searchProjectMarkdown: (owner, projectId, query) => projectService.searchMarkdownForOwner(owner, projectId, query)
});
const projectAssetHandlers = createProjectAssetHandlers({
  resolve: (owner, projectId, relativePath) => projectAssetService.resolveForOwner(owner, projectId, relativePath),
  importDroppedImage: (owner, projectId, sourcePath, optimize) =>
    projectAssetService.importDroppedImageForOwner(owner, projectId, sourcePath, optimize)
});
const libraryHandlers = createLibraryHandlers({
  pickLibraryFolder: () => quotationSmoke.requested
    ? Promise.resolve({
      canceled: false,
      filePaths: quotationSmoke.libraryRoot ? [quotationSmoke.libraryRoot] : []
    })
    : dialog.showOpenDialog({
      title: "Choose Library",
      properties: ["openDirectory"]
    }),
  openLibraryRoot: (owner, rootPath) => libraryService.openForOwner(owner, rootPath),
  searchLibrary: (owner, libraryId, query) => libraryService.searchForOwner(owner, libraryId, query),
  resolveQuotationForInsert: (owner, libraryId, annotationId) =>
    libraryService.resolveQuotationForInsertForOwner(owner, libraryId, annotationId)
});
const reviewerShelfSync = createReviewerShelfSyncAdapter({
  // Reviewer is started only for Shelf materialization or explicit refresh.
  // Its origin and process token stay in the main process.
  getBaseUrl: getManagedReviewerBaseUrl,
  getDesktopRequestToken: () => getReviewerProcessManager().getDesktopRequestToken(),
  getWriteCoordination: getReviewerShelfWriteCoordination,
});
let reviewerApprovalMaterialization: Promise<void> = Promise.resolve();
function handleReviewerCaptureApproved(event: Electron.IpcMainEvent, annotationId: unknown): void {
  if (typeof annotationId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(annotationId)
    || !getReviewerViewController().ownsWebContents(event.sender)) return;
  reviewerApprovalMaterialization = reviewerApprovalMaterialization.then(async () => {
    const owner = mainWindow?.webContents;
    if (owner === undefined || owner.isDestroyed()) {
      logReviewerApprovalMaterialization(() => ({
        level: "warn",
        code: "MAGINALIA_REVIEWER_APPROVAL_NO_WINDOW",
        detail: { annotation: annotationId.slice(0, 8) },
      }));
      return;
    }
    const result = await materializeApprovedReviewerRecords(owner, getConfiguredPrivateShelf(), reviewerShelfSync);
    logReviewerApprovalMaterialization(() => describeReviewerApprovalMaterialization(annotationId, result));
  }).catch((error: unknown) => {
    // Approval is authoritative in Reviewer; Shelf can be retried from Refresh Shelf.
    // The failure is only recorded (name/code, never the message) so it is no longer silent.
    logReviewerApprovalMaterialization(() => describeReviewerApprovalMaterializationFailure(annotationId, error));
  });
}
function logReviewerApprovalMaterialization(build: () => ReviewerApprovalMaterializationLog): void {
  try {
    // Building the entry is inside the try: a logging failure must neither reject the
    // approval chain nor turn a successful materialization into a logged failure.
    const entry = build();
    console[entry.level](`${entry.code} ${JSON.stringify(entry.detail)}`);
  } catch {
    // Logging must never affect approval.
  }
}
const shelfHandlers = createShelfHandlers({
  getActivePrivateShelf: (owner) => getActivePrivateShelfForDesktop(owner),
  searchPrivateShelf: (owner, libraryId, query) => libraryService.searchForOwner(owner, libraryId, query),
  synchronizePrivateShelf: reviewerShelfSync,
  reloadPrivateShelf: (owner) => getConfiguredPrivateShelf().reload(owner)
});
const referenceResolution = async (owner: object, documentText: string) => {
  const activeShelf = await getConfiguredPrivateShelf().getActive(owner);
  if (activeShelf.kind === "error") {
    return {
      kind: "error" as const,
      code: "invalid-request" as const,
      message: activeShelf.message
    };
  }
  return resolveShelfQuoteRefs(documentText, activeShelf.entities);
};
const referenceHandlers = createReferenceHandlers({ resolve: referenceResolution });
let exportDialogSequence = 0;
function createIsolatedPdfWindow(): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      partition: `maginalia-pdf-${randomUUID()}`,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      // V8 keeps this window's heap small. Making a PDF is where the app needs
      // the most memory. The editor does not get the flag: it slows typing.
      additionalArguments: ["--js-flags=--optimize-for-size"],
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, destination) => {
    if (!destination.startsWith("file:")) event.preventDefault();
  });
  window.webContents.session.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_details, callback) => callback({ cancel: true }),
  );
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  return window;
}

const exportHandlers = createExportHandlers({
  sessions: markdownFileService,
  resolve: referenceResolution,
  showSaveDialog: (defaultPath, event, format) => {
    if (exportSmoke.requested && exportSmoke.rootPath) {
      exportDialogSequence += 1;
      return Promise.resolve({
        canceled: false,
        filePath: path.join(exportSmoke.rootPath, `export-${exportDialogSequence}.resolved.${format === "markdown" ? "md" : format}`)
      });
    }
    const ownerWindow = BrowserWindow.fromWebContents(event.sender as WebContents);
    const options = {
      title: `Export ${format === "markdown" ? "Markdown" : format.toUpperCase()}`,
      defaultPath,
      filters: [{
        name: format === "markdown" ? "Markdown" : format.toUpperCase(),
        extensions: [format === "markdown" ? "md" : format]
      }]
    };
    const parent = (exoWindows.focusedChild() as BrowserWindow | null) ?? ownerWindow;
    return parent === null
      ? dialog.showSaveDialog(options)
      : dialog.showSaveDialog(parent, options);
  },
  resolveProjectAsset: (owner, projectId, relativePath) =>
    projectAssetService.resolveForOwner(owner, projectId, relativePath),
  // 0.2.4 (EXP-04): one PDF engine, Vivliostyle, in development and in the packaged app.
  writePdf: (outputPath, document, settings, images) => !app.isPackaged && process.env.MAGINALIA_PDF_ENGINE === "vivliostyle-cli"
    ? writePdfWithVivliostyle(outputPath, document, settings, undefined, {}, images)
    : writePdfWithVivliostyleEngine(outputPath, document, settings, createIsolatedPdfWindow, path.join(__dirname, "..", "vivliostyle", "vivliostyle-page.js"), undefined, images),
  writeDocx: (outputPath, document, settings, images) => app.isPackaged
    ? writeDocxWithPandoc(outputPath, document, settings, resolvePackagedRuntimePaths(process.resourcesPath).pandocExecutable, images)
    : writeDocxWithPandoc(outputPath, document, settings, undefined, images)
});
const repositoryHandlers = createRepositoryHandlers({
  pickParentFolder: () => repositorySmoke.requested
    ? Promise.resolve({
      canceled: false,
      filePaths: repositorySmoke.rootPath
        ? [path.join(repositorySmoke.rootPath, "repository-parent")]
        : []
    })
    : dialog.showOpenDialog({
      title: "Create Repository",
      properties: ["openDirectory"]
    }),
  pickRepositoryFolder: () => repositorySmoke.requested
    ? Promise.resolve({ canceled: true, filePaths: [] })
    : dialog.showOpenDialog({
      title: "Open Repository",
      properties: ["openDirectory"]
    }),
  createRepository: (owner, parentRoot, kind, title) =>
    repositoryService.createForOwner(owner, parentRoot, kind, title),
  openRepository: (owner, root) => repositoryService.openForOwner(owner, root),
  resolveRepository: (owner, repositoryId) => repositoryService.resolveForOwner(owner, repositoryId),
  createHistory: (owner, repositoryId) => repositoryService.createHistoryForOwner(owner, repositoryId),
  listHistory: (owner, repositoryId) => repositoryService.listHistoryForOwner(owner, repositoryId),
  pickHistoryDestinationParent: () => repositorySmoke.requested
    ? Promise.resolve({
      canceled: false,
      filePaths: repositorySmoke.rootPath
        ? [path.join(repositorySmoke.rootPath, "history-destination")]
        : []
    })
    : dialog.showOpenDialog({
      title: "Open History Copy",
      properties: ["openDirectory"]
    }),
  openHistoryCopy: (owner, repositoryId, historyId, destinationParentRoot) => {
    return repositoryService.openHistoryCopyForOwner(owner, repositoryId, historyId, destinationParentRoot);
  },
  openDocument: (owner, root) => documentWorkspaceService.openForOwner(owner, root),
  openLibrary: (owner, root) => libraryService.openPrivateShelfForOwner(owner, root)
});
const INVALID_REQUEST: MarkdownFailure = {
  kind: "error",
  code: "invalid-request",
  message: "The Markdown save request was invalid."
};
let mainWindow: BrowserWindow | null = null;
let autosaveQuitSequence = 0;
type PendingAutosaveQuit = {
  readonly resolve: (ok: boolean) => void;
  readonly timer: NodeJS.Timeout;
};
const pendingAutosaveQuit = new Map<string, PendingAutosaveQuit>();
type PendingModCapability = {
  readonly modId: string;
  readonly resolve: (response: ModCapabilityResponse) => void;
  readonly timer: NodeJS.Timeout;
};

const pendingModCapabilities = new Map<string, PendingModCapability>();
let modCapabilitySequence = 0;

function installNativeApplicationMenu(snapshot: Parameters<typeof createApplicationMenuTemplate>[0]): void {
  const template = createApplicationMenuTemplate(snapshot, (commandId) => {
    dispatchApplicationMenuCommand(commandId, (channel, validatedCommandId) => {
      const window = mainWindow;
      if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) return;
      window.webContents.send(channel, validatedCommandId);
    });
  }, process.platform);
  exoWindows.keepChildrenBare(() => Menu.setApplicationMenu(Menu.buildFromTemplate(template)));
}

function resolveModCapability(requestId: string, response: ModCapabilityResponse): boolean {
  const pending = pendingModCapabilities.get(requestId);
  if (pending === undefined) return false;
  pendingModCapabilities.delete(requestId);
  clearTimeout(pending.timer);
  pending.resolve(response);
  return true;
}

function requestRendererModCapability(
  modId: string,
  request: ModCapabilityRequest
): Promise<ModCapabilityResponse> {
  const window = mainWindow;
  if (window === null || window.isDestroyed()) {
    return Promise.resolve({ kind: "error", message: "The editor window is unavailable." });
  }
  const requestId = `renderer-${Date.now()}-${modCapabilitySequence++}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingModCapabilities.delete(requestId);
      resolve({ kind: "error", message: "The Mod capability request timed out." });
    }, request.kind === "ui-pick" || request.kind === "ui-input" ? 600_000 : 5_000); // a person answers dialogs
    pendingModCapabilities.set(requestId, { modId, resolve, timer });
    try {
      window.webContents.send(MOD_CAPABILITY_REQUEST_CHANNEL, {
        modId,
        kind: request.kind,
        requestId,
        value: request.value
      });
    } catch {
      clearTimeout(timer);
      pendingModCapabilities.delete(requestId);
      resolve({ kind: "error", message: "The editor window is unavailable." });
    }
  });
}

const modStateStore = createModStateStore(userDataPath);
const modHost = new ModHost({
  userDataPath,
  readDisabled: () => modStateStore.readDisabled(),
  onCapabilityRequest: (modId, request) => requestRendererModCapability(modId, request),
  onError: (message, error) => console.error(
    `MAGINALIA_MOD_ERROR ${message}${error instanceof Error ? ` ${error.message}` : error === undefined ? "" : ` ${JSON.stringify(error)}`}`
  )
});
// The renderer may request the initial snapshot as soon as its preload is
// ready. Keep that request behind the one startup discovery pass so a valid
// first-party Mod cannot appear to be missing merely because utility-process
// activation is still in flight.
let modHostReady: Promise<unknown> | undefined;

let writingSmokeFinished = false;
let settingsSmokeFinished = false;
let workspaceSmokeFinished = false;
let projectSmokeFinished = false;
let quotationSmokeFinished = false;
let repositorySmokeFinished = false;
let shelfSmokeFinished = false;
let d5SmokeFinished = false;
let exportSmokeFinished = false;
let gSmokeFinished = false;
let hSmokeFinished = false;
let h5SmokeFinished = false;
let workdeskPersistenceSmokeFinished = false;

/** The renderer document URL without query or hash (smoke runs add a query). */
function rendererDocumentUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") return null;
    // Compare the decoded file path: Electron's loadFile and pathToFileURL may
    // escape non-ASCII folder names differently; Windows paths ignore case.
    const decoded = decodeURIComponent(parsed.pathname).normalize("NFC");
    return `${parsed.host}|${process.platform === "win32" ? decoded.toLowerCase() : decoded}`;
  } catch {
    return null;
  }
}

let trustedRendererDocumentUrl: string | null = null;
/** The same page as a URL (`trustedRendererDocumentUrl` is a comparison key). */
let trustedRendererDocumentHref: string | null = null;

function isTrustedRendererUrl(url: string): boolean {
  return trustedRendererDocumentUrl !== null && rendererDocumentUrl(url) === trustedRendererDocumentUrl;
}

function isLiveMainWindowSender(owner: object): owner is WebContents {
  const window = mainWindow;
  if (window === null || window.isDestroyed()) return false;
  const sender = window.webContents;
  return sender === owner && !sender.isDestroyed() && isTrustedRendererUrl(sender.getURL());
}

/**
 * Every main-window IPC request must come from the main window's top frame
 * while it shows MAGINALIA's own page. Requests from any other WebContents,
 * from a subframe, or from a page the window was navigated to are refused.
 */
function isTrustedMainWindowEvent(event: Electron.IpcMainInvokeEvent): boolean {
  if (!isLiveMainWindowSender(event.sender)) return false;
  const frame = event.senderFrame;
  return frame !== null && frame === event.sender.mainFrame && isTrustedRendererUrl(frame.url);
}

/** Native windows of the exo (exo protocol 1.3). `screen` is read lazily: Electron has it only once ready. */
const exoWindows = createExoWindows({
  restartScreen: () => (smokeMode ? "reload" : frameRestarter.restart()),
  getRendererDocumentUrl: () => trustedRendererDocumentHref,
  screen: { getAllDisplays: () => screen.getAllDisplays(), getPrimaryDisplay: () => screen.getPrimaryDisplay() },
  getIconPath: () => applicationIconPath(),
  isTrustedSender: isLiveMainWindowSender
});
// The Reviewer view in a closing window is closed with it, before the window is destroyed.
exoWindows.onBeforeChildClose((id) => {
  if (reviewerViewController?.targetWindowId() === id) reviewerViewController.close();
});

/** Which frame the current main window was made with (it cannot be changed afterwards). */
let mainWindowFrameKind: MainFrameKind = "ordinary";

/** 「画面の形」 changed to one with another frame: a new main window takes over, then the old one goes. */
const frameRestarter = createFrameRestarter<BrowserWindow>({
  current: () => mainWindow,
  currentKind: () => mainWindowFrameKind,
  wantedKind: () => readMainFrameKind(userDataPath),
  release: () => {
    reviewerViewController?.close();
    exoWindows.closeAll();
  },
  create: (frame, bounds) => {
    const previous = mainWindow!;
    const previousGuard = mainWindowCloseGuard;
    const previousFrame = mainWindowFrameKind;
    const keepOld = (): void => {
      mainWindow = previous;
      mainWindowCloseGuard = previousGuard;
      mainWindowFrameKind = previousFrame;
      exoWindows.attachMainWindow(previous);
    };
    let loaded: () => void = () => undefined;
    let failed: (error: unknown) => void = () => undefined;
    const ready = new Promise<void>((resolve, reject) => { loaded = resolve; failed = reject; });
    try {
      mainWindow = createMainWindow({ frame, bounds, loaded, failed });
    } catch (error: unknown) {
      keepOld();
      throw error;
    }
    return { window: mainWindow, ready, keepOld };
  }
});

/** `ipcMain.handle` for main-window channels, with the sender check applied to every request. */
const mainWindowIpc = {
  handle(channel: string, listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedMainWindowEvent(event)) {
        throw new Error("MAGINALIA_IPC_UNTRUSTED_SENDER");
      }
      return listener(event, ...args);
    });
  }
};

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

function failWritingSmoke(error: unknown): void {
  if (writingSmokeFinished) return;
  writingSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_WRITING_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeWritingSmoke(): void {
  if (writingSmokeFinished) return;
  writingSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_WRITING_SMOKE_OK");
  app.quit();
}

function failSettingsSmoke(error: unknown): void {
  if (settingsSmokeFinished) return;
  settingsSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_SETTINGS_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeSettingsSmoke(): void {
  if (settingsSmokeFinished) return;
  settingsSmokeFinished = true;
  console.log("MAGINALIA_SETTINGS_SMOKE_OK");
  app.exit(0);
}

function failWorkspaceSmoke(error: unknown): void {
  if (workspaceSmokeFinished) return;
  workspaceSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_WORKSPACE_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeWorkspaceSmoke(): void {
  if (workspaceSmokeFinished) return;
  workspaceSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_WORKSPACE_SMOKE_OK");
  app.quit();
}

function failProjectSmoke(error: unknown): void {
  if (projectSmokeFinished) return;
  projectSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_PROJECT_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeProjectSmoke(): void {
  if (projectSmokeFinished) return;
  projectSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_PROJECT_SMOKE_OK");
  app.quit();
}

function failQuotationSmoke(error: unknown): void {
  if (quotationSmokeFinished) return;
  quotationSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_QUOTATION_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeQuotationSmoke(): void {
  if (quotationSmokeFinished) return;
  quotationSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_QUOTATION_SMOKE_OK");
  app.quit();
}

function failRepositorySmoke(error: unknown): void {
  if (repositorySmokeFinished) return;
  repositorySmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_REPOSITORY_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeRepositorySmoke(): void {
  if (repositorySmokeFinished) return;
  repositorySmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_REPOSITORY_SMOKE_OK");
  app.quit();
}

function failShelfSmoke(error: unknown): void {
  if (shelfSmokeFinished) return;
  shelfSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_SHELF_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeShelfSmoke(): void {
  if (shelfSmokeFinished) return;
  shelfSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_SHELF_SMOKE_OK");
  app.quit();
}

function failD5Smoke(error: unknown): void {
  if (d5SmokeFinished) return;
  d5SmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_D5_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeD5Smoke(): void {
  if (d5SmokeFinished) return;
  d5SmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_D5_SMOKE_OK");
  app.quit();
}

function failExportSmoke(error: unknown): void {
  if (exportSmokeFinished) return;
  exportSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_EXPORT_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeExportSmoke(): void {
  if (exportSmokeFinished) return;
  exportSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_EXPORT_SMOKE_OK");
  app.quit();
}

function failGSmoke(error: unknown): void {
  if (gSmokeFinished) return;
  gSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_G_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeGSmoke(): void {
  if (gSmokeFinished) return;
  gSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_G_SMOKE_OK");
  app.quit();
}

function failHSmoke(error: unknown): void {
  if (hSmokeFinished) return;
  hSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_H_SMOKE_FAILED ${message}`);
  app.exit(1);
}

function completeHSmoke(): void {
  if (hSmokeFinished) return;
  hSmokeFinished = true;
  console.log("MAGINALIA_ELECTRON_H_SMOKE_OK");
  app.quit();
}

function failWorkdeskPersistenceSmoke(error: unknown): void {
  if (workdeskPersistenceSmokeFinished) return;
  workdeskPersistenceSmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_WORKDESK_PERSISTENCE_FAILED ${message}`);
  app.exit(1);
}

function completeWorkdeskPersistenceSmoke(): void {
  if (workdeskPersistenceSmokeFinished) return;
  workdeskPersistenceSmokeFinished = true;
  const stage = workdeskPersistenceSmoke.restore ? "restore" : "first-run";
  console.log(`MAGINALIA_ELECTRON_WORKDESK_PERSISTENCE_OK appName=${JSON.stringify(applicationIdentity.applicationName)} stage=${stage} pickerCalls=${workdeskPersistencePickerInvocationCount} userData=${JSON.stringify(userDataPath)} pathStore=${JSON.stringify(workdeskPathStorePath)}`);
  app.quit();
}

function failH5Smoke(error: unknown): void {
  if (h5SmokeFinished) return;
  h5SmokeFinished = true;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`MAGINALIA_ELECTRON_H5_SMOKE_FAILED ${message}`);
  // H.5 may already own Python. Stop it through the production graceful path
  // before failing the smoke process, rather than using immediate app.exit.
  void getReviewerProcessManager().shutdown().finally(() => app.exit(1));
}

function completeH5Smoke(): void {
  if (h5SmokeFinished) return;
  h5SmokeFinished = true;
  app.quit();
}

async function handleOpenMarkdown(event: IpcMainInvokeEvent): Promise<OpenMarkdownResult> {
  if (editorSmoke.requested && editorSmoke.filePath) return markdownFileService.openForOwner(event.sender, editorSmoke.filePath);
  if (writingSmoke.requested) {
    if (!writingSmoke.filePath) {
      return {
        kind: "error",
        code: "invalid-request",
        message: "The writing smoke fixture path was not provided."
      };
    }
    return markdownFileService.openForOwner(event.sender, writingSmoke.filePath);
  }

  const selection = await dialog.showOpenDialog({
    title: "Open Markdown",
    properties: ["openFile"],
    filters: [{ name: "Markdown", extensions: ["md", "markdown"] }]
  });
  if (selection.canceled || selection.filePaths.length === 0) return { kind: "cancelled" };
  return markdownFileService.openForOwner(event.sender, selection.filePaths[0]);
}

function handleSaveMarkdown(event: IpcMainInvokeEvent, value: unknown): Promise<SaveMarkdownResult> {
  if (!isSaveMarkdownRequest(value)) return Promise.resolve(INVALID_REQUEST);
  return markdownFileService.saveForOwner(event.sender, value).then((result) => {
    // Told here and not only by the page: on a close, the page is gone before its own message arrives.
    const filePath = result.kind === "saved" ? markdownFileService.pathForOwner(event.sender, value.sessionId) : null;
    const root = filePath === null ? null : documentWorkspaceService.rootContaining(event.sender, filePath);
    if (root !== null) backupSync?.noteSaved(root);
    return result;
  });
}

async function handleLoadMods(event: IpcMainInvokeEvent, ...args: readonly unknown[]) {
  if (args.length !== 0 || !isLiveMainWindowSender(event.sender)) {
    return modHost.snapshot();
  }
  await modHostReady;
  return modHost.snapshot();
}

async function handleReloadMods(event: IpcMainInvokeEvent, ...args: readonly unknown[]) {
  if (args.length !== 0 || !isLiveMainWindowSender(event.sender)) {
    return modHost.snapshot();
  }
  await modHostReady;
  return modHost.reload();
}

async function handleOpenModsFolder(event: IpcMainInvokeEvent, ...args: readonly unknown[]) {
  if (args.length !== 0 || !isLiveMainWindowSender(event.sender)) {
    return { kind: "error" as const, message: "The Mods request was invalid." };
  }
  try {
    await modHost.openModsFolder();
    return { kind: "opened" as const };
  } catch {
    return { kind: "error" as const, message: "The Mods folder could not be opened." };
  }
}

async function handleInvokeModCommand(event: IpcMainInvokeEvent, value: unknown, ...args: readonly unknown[]) {
  if (args.length !== 0 || !isLiveMainWindowSender(event.sender) || !isModCommandRequest(value)) {
    return { kind: "error" as const, code: "invalid-request" as const, message: "The Mod request was invalid." };
  }
  try {
    const result = await modHost.invokeCommand(value.modId, value.commandId, value.args);
    return { kind: "result" as const, value: result };
  } catch {
    return { kind: "error" as const, code: "mod-unavailable" as const, message: "The Mod command is unavailable." };
  }
}

async function handleRespondModCapability(
  event: IpcMainInvokeEvent,
  value: unknown,
  ...args: readonly unknown[]
) {
  if (args.length !== 0
    || !isLiveMainWindowSender(event.sender)
    || !isModCapabilityResponseRequest(value)) {
    return { kind: "error" as const, message: "The Mod capability response was invalid." };
  }
  const accepted = resolveModCapability(value.requestId, value.response);
  return accepted
    ? { kind: "accepted" as const }
    : { kind: "error" as const, message: "The Mod capability request is no longer pending." };
}

function handleAutosaveFlushResponse(
  event: IpcMainInvokeEvent,
  value: unknown,
  ...args: readonly unknown[]
): AutosaveFlushResponseResult {
  if (args.length !== 0
    || !isLiveMainWindowSender(event.sender)
    || !isAutosaveFlushResponseRequest(value)) {
    return { kind: "error", message: "The Autosave response was invalid." };
  }
  const pending = pendingAutosaveQuit.get(value.requestId);
  if (pending === undefined) {
    return { kind: "error", message: "The Autosave request is no longer pending." };
  }
  pendingAutosaveQuit.delete(value.requestId);
  clearTimeout(pending.timer);
  pending.resolve(value.ok);
  return { kind: "accepted" };
}

async function logWorkdeskPersistenceDiagnostic(action: "open" | "restore", result: unknown): Promise<void> {
  if (process.env.MAGINALIA_WORKDESK_DIAGNOSTICS !== "1" && !workdeskPersistenceSmoke.requested) return;
  let savedState: Awaited<ReturnType<FileWorkdeskPathStore["loadForRestore"]>>;
  let stateStatus = "readable";
  try {
    savedState = await workdeskPathStore.loadForRestore();
    if (savedState === undefined) stateStatus = "missing";
  } catch (error) {
    savedState = undefined;
    stateStatus = error instanceof Error && "code" in error ? String((error as { code?: unknown }).code) : "unreadable";
  }
  const record = typeof result === "object" && result !== null
    ? result as { readonly kind?: unknown; readonly lastActiveContext?: unknown }
    : undefined;
  const resultKind = typeof record?.kind === "string" ? record.kind : "unknown";
  console.info(`MAGINALIA_WORKDESK_${action.toUpperCase()}_DIAGNOSTIC ${JSON.stringify({
    appName: applicationIdentity.applicationName,
    userDataPath,
    pathStorePath: workdeskPathStorePath,
    pathStoreState: stateStatus,
    primaryWorkdesk: savedState?.primaryWorkdesk ?? null,
    lastActiveContext: record?.lastActiveContext ?? null,
    action,
    result: resultKind,
    reason: action === "open"
      ? (resultKind === "opened" ? "folder-selected-and-opened" : "folder-selection-did-not-open")
      : (resultKind === "none" ? "no-saved-primary" : resultKind === "opened" ? "remembered-primary-restored" : "restore-failed"),
  })}`);
}

let backupSync: BackupSyncMainRegistration | undefined;

function registerMarkdownIpc(): void {
  mainWindowIpc.handle(UPDATE_APPLICATION_MENU_CHANNEL, createApplicationMenuUpdateHandler(
    () => mainWindow === null || mainWindow.isDestroyed() ? null : mainWindow.webContents,
    installNativeApplicationMenu
  ));
  mainWindowIpc.handle(CONFIGURE_COLLECTOR_SAVE_DESTINATION_CHANNEL, async (event): Promise<CollectorSaveDestinationIpcResult> => {
    if (event.sender !== mainWindow?.webContents) return { kind: "error" };
    return runCollectorSaveDestinationCommand(configureCollectorSaveDestination);
  });
  mainWindowIpc.handle(CLEAR_COLLECTOR_SAVE_DESTINATION_CHANNEL, async (event): Promise<CollectorSaveDestinationIpcResult> => {
    if (event.sender !== mainWindow?.webContents) return { kind: "error" };
    return runCollectorSaveDestinationCommand(clearCollectorSaveDestination);
  });
  mainWindowIpc.handle(COLLECTOR_LINK_CHANNEL, handleCollectorLinkRequest);
  mainWindowIpc.handle(OPEN_BUNDLED_MANUAL_CHANNEL, async (event) => {
    if (event.sender !== mainWindow?.webContents) return { kind: "error" as const };
    const folder = path.resolve(__dirname, "..", "..", "packaging", "manual");
    const { manualHtmlPath, manualPdfPath } = app.isPackaged
      ? resolvePackagedRuntimePaths(process.resourcesPath)
      : { manualHtmlPath: path.join(folder, "index.html"), manualPdfPath: path.join(folder, "マニュアル.pdf") };
    return openUserGuide({
      url: USER_GUIDE_URL,
      isOnline: () => net.isOnline(),
      fetch: (url, init) => net.fetch(url, init),
      openExternal: (url) => shell.openExternal(url),
      openPath: (file) => shell.openPath(file),
      exists: existsSync,
      files: [manualHtmlPath, manualPdfPath],
    });
  });
  mainWindowIpc.handle(GET_FIRST_RUN_STATUS_CHANNEL, async (event) => {
    if (event.sender !== mainWindow?.webContents) return { kind: "error" as const, message: "設定画面を確認できませんでした。" };
    try {
      const journal = await firstRunJournal.load();
      return journal?.stage === "complete"
        ? { kind: "complete" as const, stage: "complete" }
        : { kind: "ready" as const, stage: journal?.stage ?? "start" };
    } catch {
      return { kind: "error" as const, message: "設定を読み取れませんでした。選んだ場所のデータは変更していません。もう一度お試しください。" };
    }
  });
  mainWindowIpc.handle(RUN_FIRST_RUN_SETUP_CHANNEL, async (event, choices: unknown) => {
    if (event.sender !== mainWindow?.webContents || !isFirstRunChoices(choices)) {
      return { kind: "error" as const, message: "設定内容を確認できませんでした。画面を閉じず、もう一度お試しください。" };
    }
    return createFirstRunCoordinator(event.sender).run(event.sender, choices);
  });
  mainWindowIpc.handle(OPEN_MARKDOWN_CHANNEL, handleOpenMarkdown);
  mainWindowIpc.handle(SAVE_MARKDOWN_CHANNEL, handleSaveMarkdown);
  mainWindowIpc.handle(OPEN_DOCUMENT_CHANNEL, documentWorkspaceHandlers.openDocument);
  mainWindowIpc.handle(OPEN_MANUSCRIPT_CHANNEL, documentWorkspaceHandlers.openManuscript);
  mainWindowIpc.handle(LIST_EXPLORER_CHANNEL, explorerHandlers.listExplorer);
  mainWindowIpc.handle(CREATE_EXPLORER_FOLDER_CHANNEL, explorerHandlers.createFolder);
  mainWindowIpc.handle(DELETE_EXPLORER_FILE_CHANNEL, explorerHandlers.deleteFile);
  mainWindowIpc.handle(MOVE_EXPLORER_ENTRY_CHANNEL, explorerHandlers.moveEntry);
  mainWindowIpc.handle(OPEN_PROJECT_CHANNEL, projectHandlers.openProject);
  mainWindowIpc.handle(CREATE_PROJECT_CHANNEL, projectHandlers.createProject);
  mainWindowIpc.handle(RESTORE_PROJECT_CHANNEL, projectHandlers.restoreProject);
  mainWindowIpc.handle(OPEN_PROJECT_FILE_CHANNEL, projectHandlers.openProjectFile);
  mainWindowIpc.handle(CREATE_PROJECT_FILE_CHANNEL, projectHandlers.createProjectFile);
  // Workdesk responses are explicit data-transfer objects. Cloning here also
  // makes the main/preload boundary reject any accidental service object
  // before Electron attempts to serialize it for a renderer.
  const workdeskIpc = <T>(handler: (event: Electron.IpcMainInvokeEvent, ...args: readonly unknown[]) => Promise<T>) =>
    async (event: Electron.IpcMainInvokeEvent, ...args: readonly unknown[]): Promise<T> =>
      structuredClone(await handler(event, ...args));
  mainWindowIpc.handle(OPEN_WORKDESK_CHANNEL, async (event, ...args) => {
    const result = await workdeskIpc(workdeskHandlers.openWorkdesk)(event, ...args);
    await logWorkdeskPersistenceDiagnostic("open", result);
    return result;
  });
  mainWindowIpc.handle(CREATE_WORKDESK_CHANNEL, workdeskIpc(workdeskHandlers.createWorkdesk));
  mainWindowIpc.handle(RESTORE_WORKDESK_CHANNEL, async (event, ...args) => {
    const result = await workdeskIpc(workdeskHandlers.restoreWorkdesk)(event, ...args);
    await logWorkdeskPersistenceDiagnostic("restore", result);
    return result;
  });
  mainWindowIpc.handle(RETURN_TO_WORKDESK_CHANNEL, workdeskIpc(workdeskHandlers.returnToWorkdesk));
  mainWindowIpc.handle(SAVE_WORKDESK_CONTEXT_CHANNEL, workdeskIpc(workdeskHandlers.saveWorkdeskContext));
  mainWindowIpc.handle(CREATE_WORKDESK_FILE_CHANNEL, workdeskIpc(workdeskHandlers.createWorkdeskFile));
  mainWindowIpc.handle(CREATE_WORKDESK_PROJECT_CHANNEL, workdeskIpc(workdeskHandlers.createWorkdeskProject));
  mainWindowIpc.handle(REGISTER_WORKDESK_PROJECT_CHANNEL, workdeskIpc(workdeskHandlers.registerWorkdeskProject));
  mainWindowIpc.handle(REMOVE_WORKDESK_PROJECT_CHANNEL, workdeskIpc(workdeskHandlers.removeWorkdeskProject));
  mainWindowIpc.handle(OPEN_WORKDESK_PROJECT_CHANNEL, workdeskIpc(workdeskHandlers.openWorkdeskProject));
  mainWindowIpc.handle(COPY_WORKDESK_FILE_TO_PROJECT_CHANNEL, workdeskIpc(workdeskHandlers.copyWorkdeskFileToProject));
  mainWindowIpc.handle(RESOLVE_INTERNAL_LINK_CHANNEL, projectLinkHandlers.resolveInternalLink);
  mainWindowIpc.handle(OPEN_INTERNAL_LINK_CHANNEL, projectLinkHandlers.openInternalLink);
  mainWindowIpc.handle(OPEN_EXTERNAL_LINK_CHANNEL, projectLinkHandlers.openExternalLink);
  mainWindowIpc.handle(RESOLVE_SYNCED_BLOCK_DOCUMENT_CHANNEL, syncedBlockHandlers.resolveSyncedBlockDocument);
  mainWindowIpc.handle(SEARCH_PROJECT_MARKDOWN_CHANNEL, projectSearchHandlers.searchProjectMarkdown);
  mainWindowIpc.handle(RESOLVE_PROJECT_ASSET_CHANNEL, projectAssetHandlers.resolveAsset);
  mainWindowIpc.handle(IMPORT_DROPPED_IMAGE_CHANNEL, projectAssetHandlers.importDroppedImage);
  mainWindowIpc.handle(OPEN_LIBRARY_CHANNEL, libraryHandlers.openLibrary);
  mainWindowIpc.handle(SEARCH_LIBRARY_CHANNEL, libraryHandlers.searchLibrary);
  mainWindowIpc.handle(RESOLVE_QUOTATION_FOR_INSERT_CHANNEL, libraryHandlers.resolveQuotationForInsert);
  mainWindowIpc.handle(SEARCH_SHELF_CHANNEL, shelfHandlers.searchShelf);
  mainWindowIpc.handle(REFRESH_SHELF_CHANNEL, shelfHandlers.refreshShelf);
  mainWindowIpc.handle(CHANGE_PRIVATE_SHELF_CHANNEL, rendererPrivateShelfHandlers.changePrivateShelf);
  ipcMain.handle(REVIEWER_SHELF_STATUS_CHANNEL, reviewerShelfSettingsHandlers.getShelfStatus);
  ipcMain.handle(REVIEWER_SHELF_CHANGE_CHANNEL, reviewerShelfSettingsHandlers.requestShelfChange);
  mainWindowIpc.handle(OPEN_REVIEWER_VIEW_CHANNEL, (_event, windowId: unknown, annotationId: unknown) => {
    // Never a URL: only the id of an exo window that is open (an unknown id fails in the host factory) and a quotation's id.
    if (windowId !== undefined && typeof windowId !== "string") throw new Error("MAGINALIA_REVIEWER_INVALID_WINDOW");
    return getReviewerViewController().open(windowId, typeof annotationId === "string" ? annotationId : undefined);
  });
  mainWindowIpc.handle(CLOSE_REVIEWER_VIEW_CHANNEL, () => getReviewerViewController().close());
  mainWindowIpc.handle(SET_REVIEWER_VIEW_BOUNDS_CHANNEL, (event, bounds: unknown) => {
    if (event.sender !== mainWindow?.webContents || !isSafeReviewerViewBounds(bounds)) return;
    getReviewerViewController().setBounds(bounds);
  });
  ipcMain.on(REVIEWER_APPROVAL_NOTIFICATION_CHANNEL, handleReviewerCaptureApproved);
  mainWindowIpc.handle(RESOLVE_REFERENCES_CHANNEL, referenceHandlers.resolveReferences);
  mainWindowIpc.handle(RESOLVE_EXPORT_CHANNEL, exportHandlers.resolveExport);
  mainWindowIpc.handle(WRITE_EXPORT_CHANNEL, exportHandlers.writeExport);
  mainWindowIpc.handle(LOAD_MODS_CHANNEL, handleLoadMods);
  mainWindowIpc.handle(RELOAD_MODS_CHANNEL, handleReloadMods);
  mainWindowIpc.handle(OPEN_MODS_FOLDER_CHANNEL, handleOpenModsFolder);
  mainWindowIpc.handle(INVOKE_MOD_COMMAND_CHANNEL, handleInvokeModCommand);
  mainWindowIpc.handle(RESPOND_MOD_CAPABILITY_CHANNEL, handleRespondModCapability);
  mainWindowIpc.handle(AUTOSAVE_FLUSH_RESPONSE_CHANNEL, handleAutosaveFlushResponse);
  mainWindowIpc.handle(LOAD_WORKSPACE_STATE_CHANNEL, workspaceStateHandlers.loadWorkspaceState);
  mainWindowIpc.handle(SAVE_WORKSPACE_STATE_CHANNEL, workspaceStateHandlers.saveWorkspaceState);
  mainWindowIpc.handle(CREATE_REPOSITORY_CHANNEL, repositoryHandlers.createRepository);
  mainWindowIpc.handle(CREATE_REPOSITORY_HISTORY_CHANNEL, repositoryHandlers.createRepositoryHistory);
  mainWindowIpc.handle(LIST_REPOSITORY_HISTORY_CHANNEL, repositoryHandlers.listRepositoryHistory);
  mainWindowIpc.handle(OPEN_REPOSITORY_CHANNEL, repositoryHandlers.openRepository);
  mainWindowIpc.handle(OPEN_REPOSITORY_HISTORY_CHANNEL, repositoryHandlers.openRepositoryHistory);
  mainWindowIpc.handle(OPEN_REPOSITORY_DOCUMENT_CHANNEL, repositoryHandlers.openRepositoryDocument);
  mainWindowIpc.handle(USE_REPOSITORY_SHELF_CHANNEL, repositoryHandlers.useRepositoryShelf);
  exoWindows.registerIpc(mainWindowIpc);
  // OS dialogs open over the exo window in front.
  const dialogWindows = exoWindows.dialogParent(BrowserWindow);
  registerSettingsPanelMain({ ipcMain, getUserDataPath: () => userDataPath, resolveProjectRoot: (owner, projectId) => documentWorkspaceService.resolveDocumentRoot(owner, projectId), electron: { dialog, BrowserWindow: dialogWindows }, isTrustedSender: isLiveMainWindowSender });
  registerThemeMain({ ipcMain, getUserDataPath: () => userDataPath, electron: { dialog, BrowserWindow: dialogWindows }, isTrustedSender: isLiveMainWindowSender });
  backupSync ??= registerBackupSyncMain({
    ipcMain,
    getUserDataPath: () => userDataPath,
    safeStorage,
    openExternal: (url) => shell.openExternal(url),
    chooseEmptyFolder: async (sender) => {
      const owner = dialogWindows.fromWebContents(sender as WebContents);
      const options: OpenDialogOptions = { title: "復元先の空のフォルダを選択", properties: ["openDirectory", "createDirectory"] };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return result.canceled || result.filePaths.length !== 1 ? null : result.filePaths[0] ?? null;
    },
    resolveProjectRoot: (owner, projectId) => documentWorkspaceService.resolveDocumentRoot(owner, projectId),
    resolveFolderRoot: async (owner, target) => {
      if (target === "workdesk") {
        const workdesk = await workdeskService.restorePrimary().catch(() => undefined);
        return workdesk && "identity" in workdesk ? workdesk.canonicalRoot : null;
      }
      const shelf = await getActivePrivateShelfForDesktop(owner).catch(() => undefined);
      return shelf && shelf.kind === "private-shelf" && !shelf.folderIdentityRecovery ? shelf.canonicalRoot : null;
    },
    listWorkdeskProjects: async () => {
      const workdesk = await workdeskService.restorePrimary();
      if (!workdesk || !("identity" in workdesk)) return [];
      return Promise.all((await workdeskService.listRegisteredProjects(workdesk)).map(async (project) => ({
        title: project.title,
        root: project.available
          ? await workdeskService.resolveRegisteredProject(workdesk, project.projectIdentityId).then((child) => child.canonicalRoot, () => null)
          : null
      })));
    },
    historyOptions: async (root) => {
      const identity = await readRepositoryIdentity(root);
      return identity.kind === "workbench" ? { excludedDirectories: await workdeskService.historyExcludedChildDirectories(root, identity) } : undefined;
    },
    documents: {
      changedOnDisk: (owner, underRoot) => markdownFileService.changedOnDiskForOwner(owner, underRoot),
      peek: (owner, sessionId) => markdownFileService.peekForOwner(owner, sessionId),
      accept: (owner, sessionId, text) => markdownFileService.acceptForOwner(owner, sessionId, text)
    },
    afterFastForward: async (owner, target) => {
      if (target === "shelf") await libraryService.reloadForOwner(owner);
    },
    isTrustedSender: isLiveMainWindowSender,
    isPackaged: app.isPackaged
  });
  registerExportPresetsMain({ ipcMain, resolveProjectRoot: (owner, projectId) => documentWorkspaceService.resolveDocumentRoot(owner, projectId), isTrustedSender: isLiveMainWindowSender });
  registerExoStorageMain({ ipcMain, getUserDataPath: () => userDataPath, electron: { dialog, BrowserWindow: dialogWindows }, resolveProjectRoot: (owner, projectId) => documentWorkspaceService.resolveDocumentRoot(owner, projectId), isTrustedSender: isLiveMainWindowSender });
  registerBibliographyMain({ ipcMain, resolveProjectRoot: (owner, projectId) => documentWorkspaceService.resolveDocumentRoot(owner, projectId), isTrustedSender: isLiveMainWindowSender });
  registerManuscriptCountMain({ ipcMain, isTrustedSender: isLiveMainWindowSender, resolve: referenceResolution, listMarkdown: (owner, projectId) => documentWorkspaceService.listProjectMarkdownForOwner(owner, projectId) });
  registerTutorialMain({ ipcMain, isTrustedSender: isLiveMainWindowSender, getActivePrivateShelf: getActivePrivateShelfForDesktop, tutorialRoot: getTutorialResourceRoot });
  // 0.2.15 (#45): a rebuildable cache over the Private Shelf and the Projects' files; never an authority.
  registerLibraryIndexMain({
    ipcMain,
    indexDirectory: path.join(userDataPath, "library-index"),
    isTrustedSender: isLiveMainWindowSender,
    readShelf: async (owner) => {
      const active = await getConfiguredPrivateShelf().getActive(owner);
      return active.kind === "private-shelf" ? withRecordMemos(active.entities, active.records) : { unavailable: "本棚が設定されていないか、開けません。" };
    },
    registeredProjects: async () => {
      const workdesk = await workdeskService.restorePrimary().catch(() => undefined);
      if (workdesk === undefined || "kind" in workdesk) return [];
      const listed = await workdeskService.listRegisteredProjects(workdesk);
      return Promise.all(listed.map(async (project) => ({
        projectIdentityId: project.projectIdentityId,
        title: project.title,
        root: project.available ? await workdeskService.resolveRegisteredProject(workdesk, project.projectIdentityId).then((boundary) => boundary.canonicalRoot, () => null) : null
      })));
    },
    resolveOpenProject: async (owner, projectId) => {
      const resolved = await documentWorkspaceService.resolveDocumentRoot(owner, projectId);
      return resolved.kind === "resolved" ? { root: resolved.canonicalRoot, title: path.basename(resolved.canonicalRoot) } : null;
    }
  });
  // MPV: a document of another registered Project, shown read-only beside the manuscript.
  registerReferenceViewMain({
    ipcMain,
    isTrustedSender: isLiveMainWindowSender,
    registeredProjects: async () => {
      const workdesk = await workdeskService.restorePrimary().catch(() => undefined);
      return workdesk === undefined || "kind" in workdesk ? [] : workdeskService.listRegisteredProjects(workdesk);
    },
    resolveProjectRoot: async (projectIdentityId) => {
      const workdesk = await workdeskService.restorePrimary();
      return workdesk === undefined || "kind" in workdesk ? null : (await workdeskService.resolveRegisteredProject(workdesk, projectIdentityId)).canonicalRoot;
    }
  });
  registerKnowledgeMain({ ipcMain, resolveProjectRoot: (owner, projectId) => documentWorkspaceService.resolveDocumentRoot(owner, projectId), electron: { dialog, BrowserWindow: dialogWindows }, isTrustedSender: isLiveMainWindowSender, storeOptions: { ocr: createNdlocrEngine({ configPath: getDesktopConfigurationPaths().ndlocrConfigPath, pageReader: () => resolveReviewerJobCommand(app.isPackaged ? resolvePackagedRuntimePaths(process.resourcesPath).reviewerExecutable : null) }) } });
  registerModManagerMain({ ipcMain, userDataPath, host: modHost, state: modStateStore, ui: electronModManagerUi({ dialog, BrowserWindow: dialogWindows, shell }), isTrustedSender: isLiveMainWindowSender });
  // Same Shelf identity checks and write coordination as Reviewer materialization.
  const resolveActiveShelfRoot = async (): Promise<string> => {
    const owner = mainWindow?.webContents;
    if (owner === undefined || owner.isDestroyed()) throw new ShelfCaptureTargetError("shelf-unavailable", "The Desktop window is unavailable.");
    const active = await getConfiguredPrivateShelf().getActive(owner);
    if (active.kind !== "private-shelf") {
      throw new ShelfCaptureTargetError(await getConfiguredPrivateShelf().isPrivateShelfUnconfigured() ? "shelf-unconfigured" : "shelf-unavailable", "The Private Shelf is not available.");
    }
    return active.canonicalRoot;
  };
  const resolveShelfWriteTarget = async (): Promise<ShelfCaptureTarget> => {
    const shelfRoot = await resolveActiveShelfRoot();
    const coordination = await getReviewerShelfWriteCoordination(shelfRoot);
    return { shelfRoot, expectedShelfId: coordination.expectedShelfId, coordinationRoot: coordination.coordinationRoot };
  };
  registerShelfCaptureMain({
    ipcMain,
    isTrustedSender: isLiveMainWindowSender,
    resolveTarget: resolveShelfWriteTarget,
    // The Collector's quote writer under the native Shelf mutex (no second Shelf writer).
    writeQuote: (request) => commitShelfQuoteWithNativeLock(request)
  });
  registerDocumentHistoryMain({
    ipcMain: mainWindowIpc,
    isTrustedSender: isLiveMainWindowSender,
    store: documentHistoryStore,
    history: documentHistory,
    savedState: (owner, sessionId) => markdownFileService.getSavedStateForOwner(owner, sessionId)
  });
  registerQuoteCorrectionMain({
    ipcMain,
    isTrustedSender: isLiveMainWindowSender,
    resolveShelfRoot: resolveActiveShelfRoot,
    resolveTarget: resolveShelfWriteTarget,
    readQuote: readCorrectableShelfQuote,
    correctQuote: correctShelfQuote
  });
}

function unregisterMarkdownIpc(): void {
  backupSync?.dispose();
  backupSync = undefined;
  ipcMain.removeHandler(UPDATE_APPLICATION_MENU_CHANNEL);
  ipcMain.removeHandler(OPEN_BUNDLED_MANUAL_CHANNEL);
  ipcMain.removeHandler(CONFIGURE_COLLECTOR_SAVE_DESTINATION_CHANNEL);
  ipcMain.removeHandler(CLEAR_COLLECTOR_SAVE_DESTINATION_CHANNEL);
  ipcMain.removeHandler(COLLECTOR_LINK_CHANNEL);
  ipcMain.removeHandler(GET_FIRST_RUN_STATUS_CHANNEL);
  ipcMain.removeHandler(RUN_FIRST_RUN_SETUP_CHANNEL);
  ipcMain.removeHandler(OPEN_MARKDOWN_CHANNEL);
  ipcMain.removeHandler(SAVE_MARKDOWN_CHANNEL);
  ipcMain.removeHandler(OPEN_DOCUMENT_CHANNEL);
  ipcMain.removeHandler(OPEN_MANUSCRIPT_CHANNEL);
  ipcMain.removeHandler(OPEN_PROJECT_CHANNEL);
  ipcMain.removeHandler(CREATE_PROJECT_CHANNEL);
  ipcMain.removeHandler(RESTORE_PROJECT_CHANNEL);
  ipcMain.removeHandler(OPEN_PROJECT_FILE_CHANNEL);
  ipcMain.removeHandler(CREATE_PROJECT_FILE_CHANNEL);
  ipcMain.removeHandler(OPEN_WORKDESK_CHANNEL);
  ipcMain.removeHandler(CREATE_WORKDESK_CHANNEL);
  ipcMain.removeHandler(RESTORE_WORKDESK_CHANNEL);
  ipcMain.removeHandler(RETURN_TO_WORKDESK_CHANNEL);
  ipcMain.removeHandler(SAVE_WORKDESK_CONTEXT_CHANNEL);
  ipcMain.removeHandler(CREATE_WORKDESK_FILE_CHANNEL);
  ipcMain.removeHandler(RESOLVE_INTERNAL_LINK_CHANNEL);
  ipcMain.removeHandler(OPEN_INTERNAL_LINK_CHANNEL);
  ipcMain.removeHandler(OPEN_EXTERNAL_LINK_CHANNEL);
  ipcMain.removeHandler(RESOLVE_PROJECT_ASSET_CHANNEL);
  ipcMain.removeHandler(IMPORT_DROPPED_IMAGE_CHANNEL);
  ipcMain.removeHandler(OPEN_LIBRARY_CHANNEL);
  ipcMain.removeHandler(SEARCH_LIBRARY_CHANNEL);
  ipcMain.removeHandler(RESOLVE_QUOTATION_FOR_INSERT_CHANNEL);
  ipcMain.removeHandler(SEARCH_SHELF_CHANNEL);
  ipcMain.removeHandler(REFRESH_SHELF_CHANNEL);
  ipcMain.removeHandler(CHANGE_PRIVATE_SHELF_CHANNEL);
  ipcMain.removeHandler(REVIEWER_SHELF_STATUS_CHANNEL);
  ipcMain.removeHandler(REVIEWER_SHELF_CHANGE_CHANNEL);
  ipcMain.removeHandler(OPEN_REVIEWER_VIEW_CHANNEL);
  ipcMain.removeHandler(CLOSE_REVIEWER_VIEW_CHANNEL);
  ipcMain.removeHandler(SET_REVIEWER_VIEW_BOUNDS_CHANNEL);
  ipcMain.removeListener(REVIEWER_APPROVAL_NOTIFICATION_CHANNEL, handleReviewerCaptureApproved);
  ipcMain.removeHandler(RESOLVE_REFERENCES_CHANNEL);
  ipcMain.removeHandler(RESOLVE_EXPORT_CHANNEL);
  ipcMain.removeHandler(WRITE_EXPORT_CHANNEL);
  ipcMain.removeHandler(LOAD_MODS_CHANNEL);
  ipcMain.removeHandler(RELOAD_MODS_CHANNEL);
  ipcMain.removeHandler(OPEN_MODS_FOLDER_CHANNEL);
  ipcMain.removeHandler(INVOKE_MOD_COMMAND_CHANNEL);
  ipcMain.removeHandler(RESPOND_MOD_CAPABILITY_CHANNEL);
  ipcMain.removeHandler(AUTOSAVE_FLUSH_RESPONSE_CHANNEL);
  ipcMain.removeHandler(LOAD_WORKSPACE_STATE_CHANNEL);
  ipcMain.removeHandler(SAVE_WORKSPACE_STATE_CHANNEL);
  ipcMain.removeHandler(CREATE_REPOSITORY_CHANNEL);
  ipcMain.removeHandler(CREATE_REPOSITORY_HISTORY_CHANNEL);
  ipcMain.removeHandler(LIST_REPOSITORY_HISTORY_CHANNEL);
  ipcMain.removeHandler(OPEN_REPOSITORY_CHANNEL);
  ipcMain.removeHandler(OPEN_REPOSITORY_HISTORY_CHANNEL);
  ipcMain.removeHandler(OPEN_REPOSITORY_DOCUMENT_CHANNEL);
  ipcMain.removeHandler(USE_REPOSITORY_SHELF_CHANNEL);
  markdownFileService.dispose();
  documentWorkspaceService.dispose();
  libraryService.dispose();
  repositoryService.dispose();
}

let startupProgressWindow: BrowserWindow | null = null;
let startupProgressWindowReady = false;
let startupProgressWindowShown = false;
let startupProgressState: BrandProgressState = createBrandProgressState(`${PRODUCT_DISPLAY_NAME} を起動しています`, 0);
let startupOutcome: "pending" | "succeeded" | "failed" = "pending";
let startupProgressTimer: NodeJS.Timeout | null = null;
const startupProgressReadiness = new StartupProgressReadiness<BrowserWindow>(10_000);
let startupProgressWindowListenerCleanup: (() => void) | null = null;

function brandAssetRoots(): string[] {
  const roots = [
    path.join(__dirname, "..", "branding"),
    path.join(app.getAppPath(), "dist", "branding"),
    path.join(process.resourcesPath, "branding"),
    path.resolve(app.getAppPath(), "../../assets"),
  ];
  return [...new Set(roots)];
}

function resolveBrandAsset(...fileNames: string[]): string | null {
  const roots = brandAssetRoots();
  for (const fileName of fileNames) {
    const resolved = findBrandAssetPath(fileName, roots);
    if (resolved !== null) return resolved;
  }
  return null;
}

function readBrandPngDataUrl(...fileNames: string[]): string | null {
  const resolved = resolveBrandAsset(...fileNames);
  if (resolved === null) return null;
  try {
    return `data:image/png;base64,${readFileSync(resolved).toString("base64")}`;
  } catch {
    return null;
  }
}

function readBrandFontDataUrl(fileName: string): string | null {
  const resolved = resolveBrandAsset(fileName);
  if (resolved === null) return null;
  try {
    return `data:font/woff2;base64,${readFileSync(resolved).toString("base64")}`;
  } catch {
    return null;
  }
}

function applicationIconPath(): string | null {
  return findApplicationIconPath(process.platform, brandAssetRoots());
}

function updateStartupProgress(message: string, progress: number | null): void {
  startupProgressState = createBrandProgressState(message, progress);
  const window = startupProgressWindow;
  if (window !== null && !window.isDestroyed() && startupProgressWindowReady) {
    void window.webContents.executeJavaScript(brandProgressUpdateScript(startupProgressState)).catch(() => undefined);
  }
}

function waitForStartupProgressWindow(): Promise<BrowserWindow> {
  if (startupProgressWindow !== null && startupProgressWindowReady && !startupProgressWindow.isDestroyed()) {
    return Promise.resolve(startupProgressWindow);
  }
  if (startupProgressReadiness.state === "ready") {
    startupProgressReadiness.invalidate(new Error("The startup progress window closed before it could be used."));
  }
  return startupProgressReadiness.wait();
}

function cleanupStartupProgressWindowListeners(): void {
  const cleanup = startupProgressWindowListenerCleanup;
  startupProgressWindowListenerCleanup = null;
  cleanup?.();
}

function failStartupProgressWindow(window: BrowserWindow, error: unknown): void {
  startupProgressWindowReady = false;
  startupProgressWindowShown = false;
  if (startupProgressWindow === window) startupProgressWindow = null;
  startupProgressReadiness.invalidate(error);
  cleanupStartupProgressWindowListeners();
  if (!window.isDestroyed()) window.destroy();
}

function startStartupProgressWindow(delayMs: number): void {
  if (smokeMode && !brandProgressSmoke) return;
  const createWindow = () => {
    if ((startupOutcome !== "pending" && !brandProgressSmoke) || (startupProgressWindow !== null && !startupProgressWindow.isDestroyed())) return;
    const icon = applicationIconPath();
    const window = new BrowserWindow({
      width: 610,
      height: 390,
      title: MAGINALIA_APPLICATION_NAME,
      ...(icon === null ? {} : { icon }),
      center: true,
      show: false,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      autoHideMenuBar: true,
      backgroundColor: "#fffdf3",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    startupProgressWindow = window;
    const splashContents = window.webContents;
    const html = renderBrandProgressHtml({
      logoDataUrl: readBrandPngDataUrl("splash.png"),
      markerDataUrl: readBrandPngDataUrl("marker-stroke.png"),
      fontDataUrl: readBrandFontDataUrl(path.join("fonts", "jost-latin-700-normal.woff2")),
    }, brandVersionString(app));
    const onReadyToShow = () => {
      if (window.isDestroyed()) {
        failStartupProgressWindow(window, new Error("The startup progress window was destroyed before it became ready."));
        return;
      }
      if (!startupProgressReadiness.markReady(window)) return;
      startupProgressWindowReady = true;
      void window.webContents.executeJavaScript(brandProgressUpdateScript(startupProgressState)).catch(() => undefined);
      if (startupOutcome !== "succeeded" || brandProgressSmoke) {
        startupProgressWindowShown = true;
        window.show();
      }
    };
    const onClosed = () => {
      if (startupProgressWindow === window) startupProgressWindow = null;
      startupProgressWindowReady = false;
      startupProgressWindowShown = false;
      if (startupOutcome !== "succeeded") {
        startupProgressReadiness.invalidate(new Error("The startup progress window closed before startup completed."));
      }
      cleanupStartupProgressWindowListeners();
    };
    const onDidFailLoad = (_event: Electron.Event, errorCode: number, errorDescription: string, _validatedUrl: string, isMainFrame: boolean) => {
      if (!isMainFrame) return;
      failStartupProgressWindow(window, new Error(`Branded startup splash failed to load (${errorCode}): ${errorDescription}`));
    };
    window.on("ready-to-show", onReadyToShow);
    window.on("closed", onClosed);
    splashContents.on("did-fail-load", onDidFailLoad);
    startupProgressWindowListenerCleanup = () => {
      window.removeListener("ready-to-show", onReadyToShow);
      window.removeListener("closed", onClosed);
      splashContents.removeListener("did-fail-load", onDidFailLoad);
    };
    if (brandProgressSmoke && process.env.MAGINALIA_BRAND_SMOKE_DESTROY_SPLASH === "1") {
      window.destroy();
      return;
    }
    const splashUrl = brandProgressSmoke && process.env.MAGINALIA_BRAND_SMOKE_FAIL_SPLASH === "1"
      ? "maginalia-startup-smoke://invalid-splash"
      : `data:text/html;charset=UTF-8,${encodeURIComponent(html)}`;
    void window.loadURL(splashUrl).catch((error: unknown) => {
      failStartupProgressWindow(window, new Error("Branded startup splash failed to load.", { cause: error }));
    });
  };

  if (delayMs <= 0) {
    createWindow();
    return;
  }
  startupProgressTimer = setTimeout(createWindow, delayMs);
}

function completeStartupProgress(window: BrowserWindow): void {
  if (startupOutcome === "failed" || window.isDestroyed()) return;
  const completesInitialStartup = startupOutcome === "pending";
  if (completesInitialStartup) {
    startupOutcome = "succeeded";
    if (startupProgressTimer !== null) {
      clearTimeout(startupProgressTimer);
      startupProgressTimer = null;
    }
    updateStartupProgress(`${PRODUCT_DISPLAY_NAME} の準備ができました`, 1);
  }
  window.show();
  if (!completesInitialStartup) return;
  const splash = startupProgressWindow;
  if (splash !== null && !splash.isDestroyed()) {
    if (startupProgressWindowShown && splash.isVisible()) {
      setTimeout(() => {
        if (!splash.isDestroyed()) splash.close();
      }, 140);
    } else {
      splash.close();
    }
  }
}

function failMainRendererLoad(window: BrowserWindow, error: unknown): void {
  startupOutcome = "failed";
  console.error("MAGINALIA renderer failed to load", error);
  if (startupProgressTimer !== null) {
    clearTimeout(startupProgressTimer);
    startupProgressTimer = null;
  }
  const splash = startupProgressWindow;
  if (splash !== null) failStartupProgressWindow(splash, new Error("Main Renderer loading failed.", { cause: error }));

  if (brandProgressSmoke) {
    console.error("MAGINALIA_BRAND_RENDERER_LOAD_FAILED", error);
    app.exit(1);
  } else if (settingsSmokeRequested) {
    failSettingsSmoke(error);
  } else if (writingSmoke.requested) {
    failWritingSmoke(error);
  } else if (workspaceSmoke.requested) {
    failWorkspaceSmoke(error);
  } else if (projectSmoke.requested) {
    failProjectSmoke(error);
  } else if (quotationSmoke.requested) {
    failQuotationSmoke(error);
  } else if (repositorySmoke.requested) {
    failRepositorySmoke(error);
  } else if (shelfSmoke.requested) {
    failShelfSmoke(error);
  } else if (d5Smoke.requested) {
    failD5Smoke(error);
  } else if (exportSmoke.requested) {
    failExportSmoke(error);
  } else if (hSmoke.requested) {
    failHSmoke(error);
  } else if (h5Smoke.requested) {
    failH5Smoke(error);
  } else if (gSmoke.requested) {
    failGSmoke(error);
  } else if (quickSmokeMode) {
    app.exit(1);
  } else if (!smokeMode) {
    dialog.showErrorBox(
      "MAGINALIAを起動できませんでした",
      "編集画面を読み込めませんでした。MAGINALIAを終了します。\nもう一度起動してください。問題が続く場合は、アプリのインストール状態を確認してください。",
    );
    if (!window.isDestroyed()) window.destroy();
    app.exit(1);
  }
}

/** A main window that takes over from the running one; it shows itself only when its page is there. */
interface MainWindowReplacement {
  readonly frame: MainFrameKind;
  readonly bounds: Electron.Rectangle;
  readonly loaded: () => void;
  readonly failed: (error: unknown) => void;
}

function createMainWindow(replacement?: MainWindowReplacement): BrowserWindow {
  const icon = applicationIconPath();
  // First-run setup shows no exo, so it keeps the ordinary frame.
  mainWindowFrameKind = replacement?.frame ?? (firstRunOnLaunch ? "ordinary" : readMainFrameKind(userDataPath));
  const window = new BrowserWindow({
    width: 960,
    height: 640,
    ...mainFrameOptions(mainWindowFrameKind),
    ...replacement?.bounds,
    title: MAGINALIA_APPLICATION_NAME,
    ...(icon === null ? {} : { icon }),
    show: writingSmoke.requested
      || editorSmoke.requested
      || workspaceSmoke.requested
      || projectSmoke.requested
      || quotationSmoke.requested
      || repositorySmoke.requested
      || shelfSmoke.requested
      || d5Smoke.requested
      || exportSmoke.requested
      || gSmoke.requested
      || workdeskPersistenceSmoke.requested
      || h5Smoke.requested
      || firstRunSmoke,
    webPreferences: createSecureWebPreferences(path.join(__dirname, "preload.js"))
  });
  if (!smokeMode) updateStartupProgress("編集画面を準備しています", 0.82);
  const rendererStartupGate = new RendererStartupGate(
    replacement?.loaded ?? (() => {
      if (brandProgressSmoke) {
        void waitForStartupProgressWindow().then(async (splash) => {
          const outputDirectory = process.env.MAGINALIA_BRAND_SMOKE_OUTPUT
            ?? path.join(app.getPath("temp"), "maginalia-brand-progress-smoke");
          await runBrandProgressElectronSmoke({
            splash,
            mainWindow: window,
            outputDirectory,
            applicationName: app.getName(),
            userDataPath,
            expectedUserDataPath: process.env.MAGINALIA_SMOKE_EXPECTED_USER_DATA,
            update: updateStartupProgress,
            complete: () => completeStartupProgress(window),
          });
          console.log("MAGINALIA_BRAND_PROGRESS_SMOKE_OK");
          app.exit(0);
        }).catch((error: unknown) => {
          console.error("MAGINALIA_BRAND_PROGRESS_SMOKE_FAILED", error);
          const splash = startupProgressWindow;
          if (splash !== null && !splash.isDestroyed()) failStartupProgressWindow(splash, error);
          app.exit(1);
        });
      } else if (!smokeMode) {
        completeStartupProgress(window);
      }
    }),
    replacement?.failed ?? ((error) => failMainRendererLoad(window, error)),
  );
  window.once("ready-to-show", () => rendererStartupGate.markWindowReady());
  // Resolve once at window creation so an existing explicit registry is ready
  // for normal Shelf use. The shared binding also reloads it on demand.
  void getConfiguredPrivateShelf().getActive(window.webContents);

  const rendererPath = brandProgressSmoke && process.env.MAGINALIA_BRAND_SMOKE_FAIL_RENDERER === "1"
    ? path.join(app.getPath("temp"), `maginalia-missing-renderer-${process.pid}.html`)
    : path.join(__dirname, "..", "renderer", "index.html");
  trustedRendererDocumentHref = pathToFileURL(rendererPath).href;
  trustedRendererDocumentUrl = rendererDocumentUrl(trustedRendererDocumentHref);
  // The main window only ever shows MAGINALIA's own page. A file dropped outside
  // the editor, a link without a handler, or script must not navigate it away
  // (that would drop unsaved text and hand the preload API to a foreign page).
  window.webContents.on("will-navigate", (event, destination) => {
    if (rendererDocumentUrl(destination) !== trustedRendererDocumentUrl) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, destination) => {
    if (rendererDocumentUrl(destination) !== trustedRendererDocumentUrl) event.preventDefault();
  });
  exoWindows.attachMainWindow(window);
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());

  if (firstRunSmoke) {
    const smokeOptions = {
      window,
      workdeskRoot: process.env.MAGINALIA_FIRST_RUN_SMOKE_WORKDESK ?? "",
      shelfRoot: process.env.MAGINALIA_FIRST_RUN_SMOKE_SHELF ?? "",
      downloadsRoot: process.env.MAGINALIA_FIRST_RUN_SMOKE_DOWNLOADS ?? "",
      userDataRoot: userDataPath,
      expectedUserDataRoot: process.env.MAGINALIA_SMOKE_EXPECTED_USER_DATA,
      outputDirectory: process.env.MAGINALIA_FIRST_RUN_SMOKE_OUTPUT ?? app.getPath("temp"),
      exit: (code: number) => app.exit(code),
    };
    if (!smokeOptions.workdeskRoot || !smokeOptions.shelfRoot || !smokeOptions.downloadsRoot) {
      console.error("MAGINALIA_FIRST_RUN_SMOKE_FAILED Temporary Research Table, Shelf, or Downloads path was not provided.");
      app.exit(1);
    } else {
      window.webContents.once("did-finish-load", () => {
        void runFirstRunSmoke(smokeOptions).catch((error: unknown) => {
          console.error(`MAGINALIA_FIRST_RUN_SMOKE_FAILED ${error instanceof Error ? error.message : String(error)}`);
          app.exit(1);
        });
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) {
          console.error(`MAGINALIA_FIRST_RUN_SMOKE_FAILED Renderer load ${errorCode}: ${errorDescription}`);
          app.exit(1);
        }
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        console.error(`MAGINALIA_FIRST_RUN_SMOKE_FAILED Renderer process exited: ${details.reason}`);
        app.exit(1);
      });
    }
  } else if (firstRunRestoreSmoke) {
    const workdeskRoot = process.env.MAGINALIA_FIRST_RUN_SMOKE_WORKDESK ?? "";
    if (!workdeskRoot) {
      console.error("MAGINALIA_FIRST_RUN_RESTORE_SMOKE_FAILED Temporary Research Table path was not provided.");
      app.exit(1);
    } else {
      window.webContents.once("did-finish-load", () => {
        void runFirstRunRestoreSmoke({
          window,
          workdeskRoot,
          userDataRoot: userDataPath,
          expectedUserDataRoot: process.env.MAGINALIA_SMOKE_EXPECTED_USER_DATA,
          exit: (code: number) => app.exit(code),
        }).catch((error: unknown) => {
          console.error(`MAGINALIA_FIRST_RUN_RESTORE_SMOKE_FAILED ${error instanceof Error ? error.message : String(error)}`);
          app.exit(1);
        });
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) {
          console.error(`MAGINALIA_FIRST_RUN_RESTORE_SMOKE_FAILED Renderer load ${errorCode}: ${errorDescription}`);
          app.exit(1);
        }
      });
    }
  } else if (workdeskPersistenceSmoke.requested) {
    if (!workdeskPersistenceSmoke.rootPath) {
      failWorkdeskPersistenceSmoke(new Error("The Research Table persistence fixture path was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        void runWorkdeskPersistenceSmoke({
          window,
          rootPath: workdeskPersistenceSmoke.rootPath!,
          userDataPath,
          expectedUserDataPath: process.env.MAGINALIA_SMOKE_EXPECTED_USER_DATA,
          restore: workdeskPersistenceSmoke.restore === true,
          pickerInvocationCount: () => workdeskPersistencePickerInvocationCount
        }).then(
          () => completeWorkdeskPersistenceSmoke(),
          (error: unknown) => failWorkdeskPersistenceSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failWorkdeskPersistenceSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failWorkdeskPersistenceSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failWorkdeskPersistenceSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
    }
  } else if (settingsSmokeRequested) {
    if (!writingSmoke.requested || !writingSmoke.filePath) {
      failSettingsSmoke(new Error("The Settings smoke requires the writing smoke fixture path."));
    } else {
      window.webContents.once("did-finish-load", () => {
        void runSettingsSmoke(window, settingsSmokeRestore).then(
          () => completeSettingsSmoke(),
          (error: unknown) => failSettingsSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failSettingsSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failSettingsSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failSettingsSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failSettingsSmoke(new Error("Renderer became unresponsive."));
      });
    }
  } else if (writingSmoke.requested) {
    if (!writingSmoke.filePath) {
      failWritingSmoke(new Error("The writing smoke fixture path was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        void runWritingSmoke(window, writingSmoke.filePath!).then(
          () => completeWritingSmoke(),
          (error: unknown) => failWritingSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failWritingSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failWritingSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failWritingSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failWritingSmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failWritingSmoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (workspaceSmoke.requested) {
    if (!workspaceSmoke.rootPath) {
      failWorkspaceSmoke(new Error("The workspace smoke fixture root was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        void runWorkspaceSmoke(window, workspaceSmoke.rootPath!).then(
          () => completeWorkspaceSmoke(),
          (error: unknown) => failWorkspaceSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failWorkspaceSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failWorkspaceSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failWorkspaceSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failWorkspaceSmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failWorkspaceSmoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (projectSmoke.requested) {
    if (!projectSmoke.rootPath) {
      failProjectSmoke(new Error("The project smoke fixture root was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        const smoke = projectSmoke.restore
          ? runProjectRestoreSmoke(window, projectSmoke.rootPath!)
          : runProjectSmoke(window, projectSmoke.rootPath!);
        void smoke.then(
          () => completeProjectSmoke(),
          (error: unknown) => failProjectSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failProjectSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failProjectSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failProjectSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failProjectSmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failProjectSmoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (quotationSmoke.requested) {
    if (!quotationSmoke.documentRoot || !quotationSmoke.libraryRoot) {
      failQuotationSmoke(new Error("The quotation smoke fixture roots were not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        void runQuotationSmoke(
          window,
          quotationSmoke.documentRoot!,
          quotationSmoke.libraryRoot!
        ).then(
          () => completeQuotationSmoke(),
          (error: unknown) => failQuotationSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failQuotationSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failQuotationSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failQuotationSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failQuotationSmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failQuotationSmoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (repositorySmoke.requested) {
    if (!repositorySmoke.rootPath) {
      failRepositorySmoke(new Error("The repository smoke fixture root was not provided."));
    } else {
      const security = createSecureWebPreferences(path.join(__dirname, "preload.js"));
      if (!security.contextIsolation || security.nodeIntegration || !security.sandbox) {
        failRepositorySmoke(new Error("Repository smoke security preferences are not strict."));
      }
      window.webContents.once("did-finish-load", () => {
        void runRepositorySmoke(window, repositorySmoke.rootPath!).then(
          () => completeRepositorySmoke(),
          (error: unknown) => failRepositorySmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failRepositorySmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failRepositorySmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failRepositorySmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failRepositorySmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failRepositorySmoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (shelfSmoke.requested) {
    if (!shelfSmoke.rootPath) {
      failShelfSmoke(new Error("The Shelf smoke fixture root was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        void runShelfSmoke(window, shelfSmoke.rootPath!).then(
          () => completeShelfSmoke(),
          (error: unknown) => failShelfSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failShelfSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failShelfSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failShelfSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failShelfSmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failShelfSmoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (d5Smoke.requested) {
    if (!d5Smoke.rootPath) {
      failD5Smoke(new Error("The D.5 smoke fixture root was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        const smoke = d5Smoke.restore
          ? runD5RestoreSmoke(window, d5Smoke.rootPath!, modHost.modsDirectory)
          : runD5Smoke(window, d5Smoke.rootPath!, modHost.modsDirectory);
        void smoke.then(
          () => completeD5Smoke(),
          (error: unknown) => failD5Smoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failD5Smoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failD5Smoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failD5Smoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failD5Smoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failD5Smoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (exportSmoke.requested) {
    if (!exportSmoke.rootPath) {
      failExportSmoke(new Error("The Export smoke fixture root was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        const shelfRoot = path.join(exportSmoke.rootPath!, "private-shelf");
        void libraryService.openPrivateShelfForOwner(window.webContents, shelfRoot).then((openedShelf) => {
          if (openedShelf.kind !== "opened") {
            throw new Error("The Export smoke canonical Private Shelf could not be opened.");
          }
          return runExportSmoke(window, exportSmoke.rootPath!);
        }).then(
          () => completeExportSmoke(),
          (error: unknown) => failExportSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failExportSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failExportSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failExportSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failExportSmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failExportSmoke(new Error(
            `Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`
          ));
        }
      });
    }
  } else if (h5Smoke.requested) {
    window.webContents.once("did-finish-load", () => {
      void runH5Smoke({
        reviewer: getReviewerProcessManager(),
        reviewerView: getReviewerViewController(),
        userDataPath,
        owner: window.webContents,
        configuredShelf: getConfiguredPrivateShelf(),
        libraryService,
        notifyReviewerApproval: async (annotationId) => {
          const reviewerWebContents = reviewerWebContentsForH5Smoke;
          if (reviewerWebContents === undefined || reviewerWebContents.isDestroyed()) {
            throw new Error("The embedded Reviewer WebContents is unavailable to the smoke harness.");
          }
          const safeAnnotationId = JSON.stringify(annotationId);
          await reviewerWebContents.executeJavaScript(`window.notifyDesktopShelfApproval(${safeAnnotationId})`);
        }
      }).then(
        () => completeH5Smoke(),
        (error: unknown) => failH5Smoke(error)
      );
    });
    window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
      if (isMainFrame) failH5Smoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
    });
    window.webContents.on("preload-error", (_event, preloadPath, error) => {
      failH5Smoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
    });
    window.webContents.on("render-process-gone", (_event, details) => {
      failH5Smoke(new Error(`Renderer process exited: ${details.reason}`));
    });
  } else if (hSmoke.requested) {
    if (!hSmoke.rootPath || (hSmoke.acceptance && !hSmoke.projectRootPath)) {
      failHSmoke(new Error("The Research Table smoke root or acceptance Project root was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        const smoke = hSmoke.acceptance
          ? runHNavigationAcceptanceSmoke({
            window,
            workdeskRoot: hSmoke.rootPath!,
            projectRoot: hSmoke.projectRootPath!,
            restore: hSmoke.restore === true,
            workdesks: workdeskService,
            workdeskPickerInvocationCount: () => hSmokePickerInvocationCount,
            projectPickerInvocationCount: () => hSmokeProjectPickerInvocationCount,
            registrationPromptInvocationCount: () => hSmokeRegistrationPromptInvocationCount,
          })
          : runHSmoke({
          window,
          fixtureRoot: hSmoke.rootPath!,
          restore: hSmoke.restore === true,
          workdesks: workdeskService,
          repositories: repositoryService,
          projects: projectService,
          workdeskPickerInvocationCount: () => hSmokePickerInvocationCount,
          projectPickerInvocationCount: () => hSmokeProjectPickerInvocationCount,
          registrationPromptInvocationCount: () => hSmokeRegistrationPromptInvocationCount,
          rememberWorkdeskRoot: (rootPath) => { hSmokeWorkdeskRoot = rootPath; },
          rememberProjectRoot: (rootPath) => {
            if (hSmoke.acceptance) hSmokeProjectRoot = rootPath;
            else hSmokeProjectRoots.push(rootPath);
          }
        });
        void smoke.then(
          () => completeHSmoke(),
          (error: unknown) => failHSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failHSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failHSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failHSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => failHSmoke(new Error("Renderer became unresponsive.")));
    }
  } else if (gSmoke.requested) {
    if (!gSmoke.rootPath) {
      failGSmoke(new Error("The G smoke fixture root was not provided."));
    } else {
      window.webContents.once("did-finish-load", () => {
        void (gSmoke.restore ? runGRestoreSmoke(window) : runGSmoke(window, gSmoke.rootPath!)).then(
          () => completeGSmoke(),
          (error: unknown) => failGSmoke(error)
        );
      });
      window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
        if (isMainFrame) failGSmoke(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
      });
      window.webContents.on("preload-error", (_event, preloadPath, error) => {
        failGSmoke(new Error(`Preload failed (${preloadPath}): ${error.message}`));
      });
      window.webContents.on("render-process-gone", (_event, details) => {
        failGSmoke(new Error(`Renderer process exited: ${details.reason}`));
      });
      window.webContents.on("unresponsive", () => {
        failGSmoke(new Error("Renderer became unresponsive."));
      });
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") {
          failGSmoke(new Error(`Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`));
        }
      });
    }
  } else if (quickSmokeMode) {
    const failQuickSmoke = (message: string) => {
      console.error(`MAGINALIA_ELECTRON_SMOKE_FAILED ${message}`);
      app.exit(1);
    };
    window.webContents.once("did-finish-load", () => {
      const expectedUserData = process.env.MAGINALIA_SMOKE_EXPECTED_USER_DATA;
      if (expectedUserData && path.resolve(userDataPath) !== path.resolve(expectedUserData)) {
        failQuickSmoke("Electron did not use the requested isolated userData directory");
        return;
      }
      console.log(`MAGINALIA_ELECTRON_SMOKE_OK userData=${JSON.stringify(userDataPath)}`);
      app.quit();
    });
    window.webContents.once("did-fail-load", (_event, errorCode, errorDescription) => {
      failQuickSmoke(`renderer load ${errorCode}: ${errorDescription}`);
    });
    window.webContents.once("preload-error", (_event, preloadPath, error) => {
      failQuickSmoke(`preload ${preloadPath}: ${error.message}`);
    });
    window.webContents.once("render-process-gone", (_event, details) => {
      failQuickSmoke(`renderer process ${details.reason} (exit ${details.exitCode})`);
    });
    window.webContents.once("unresponsive", () => failQuickSmoke("renderer became unresponsive"));
  }

  // The externally driven editor smoke reuses the writing-smoke renderer path (direct Open of the fixture).
  const loadOptions: LoadFileOptions | undefined = writingSmoke.requested || editorSmoke.requested
    ? { query: { smoke: "writing" } }
    : workspaceSmoke.requested
      ? { query: { smoke: "workspace" } }
      : projectSmoke.requested
        ? { query: { smoke: projectSmoke.restore ? "project-restore" : "project" } }
      : quotationSmoke.requested
      ? { query: { smoke: "quotation" } }
        : repositorySmoke.requested
          ? { query: { smoke: "repository" } }
          : shelfSmoke.requested
            ? { query: { smoke: "shelf" } }
            : d5Smoke.requested
              ? { query: { smoke: d5Smoke.restore ? "d5-restore" : "d5" } }
              : exportSmoke.requested
                ? { query: { smoke: "export" } }
                : h5Smoke.requested
                  ? { query: { smoke: "h5" } }
                : hSmoke.requested
                  ? { query: { smoke: hSmoke.acceptance
                    ? hSmoke.restore ? "h-acceptance-restore" : "h-acceptance"
                    : hSmoke.restore ? "h-restore" : "h" } }
                : gSmoke.requested
                  ? { query: { smoke: gSmoke.restore ? "g-restore" : "g" } }
                  : firstRunOnLaunch && replacement === undefined
                    ? { query: { setup: "first-run" } }
                    : undefined;
  // Smokes written for the classic screen start there while no screen is chosen; a normal start never sets this.
  const testDefaultExo = process.env.MAGINALIA_SMOKE_DEFAULT_EXO;
  const pageOptions = testDefaultExo === undefined
    ? loadOptions
    : { query: { ...loadOptions?.query, defaultExo: testDefaultExo } };
  void window.loadFile(rendererPath, pageOptions).then(
    () => rendererStartupGate.markRendererLoaded(),
    (error: unknown) => rendererStartupGate.failRendererLoad(error),
  );

  // Windows/Linux destroy the last window before before-quit runs, so the quit
  // handshake alone would skip the flush. Hold the close until pending saves
  // finish. Smoke runs keep their own window lifecycle.
  const closeGuard = new WindowCloseFlushGuard({
    requestFlush: () => requestRendererAutosaveFlush(window),
    close: () => {
      if (!window.isDestroyed()) window.close();
    },
    onFailure: async () => {
      if (window.isDestroyed()) return true;
      window.focus();
      const choice = await dialog.showMessageBox(window, {
        type: "warning",
        title: MAGINALIA_APPLICATION_NAME,
        message: "保存できていない変更があります。",
        detail: "このまま閉じると、保存できていない変更は失われます。閉じずに戻ると、保存をやり直せます。",
        buttons: ["閉じずに戻る", "保存せずに閉じる"],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      });
      return choice.response === 1;
    }
  });
  mainWindowCloseGuard = closeGuard;
  window.on("close", (event) => {
    if (smokeMode || window.webContents.isDestroyed() || window.webContents.isCrashed()) return;
    closeGuard.onClose(event);
  });

  window.on("closed", () => {
    if (mainWindowCloseGuard === closeGuard) mainWindowCloseGuard = null;
    if (settingsSmokeRequested && !settingsSmokeFinished) {
      failSettingsSmoke(new Error("Settings smoke window closed before completion."));
    }
    if (writingSmoke.requested && !settingsSmokeRequested && !writingSmokeFinished) {
      failWritingSmoke(new Error("Writing smoke window closed before completion."));
    }
    if (workspaceSmoke.requested && !workspaceSmokeFinished) {
      failWorkspaceSmoke(new Error("Workspace smoke window closed before completion."));
    }
    if (projectSmoke.requested && !projectSmokeFinished) {
      failProjectSmoke(new Error("Project smoke window closed before completion."));
    }
    if (quotationSmoke.requested && !quotationSmokeFinished) {
      failQuotationSmoke(new Error("Quotation smoke window closed before completion."));
    }
    if (repositorySmoke.requested && !repositorySmokeFinished) {
      failRepositorySmoke(new Error("Repository smoke window closed before completion."));
    }
    if (shelfSmoke.requested && !shelfSmokeFinished) {
      failShelfSmoke(new Error("Shelf smoke window closed before completion."));
    }
    if (d5Smoke.requested && !d5SmokeFinished) {
      failD5Smoke(new Error("D.5 smoke window closed before completion."));
    }
    if (exportSmoke.requested && !exportSmokeFinished) {
      failExportSmoke(new Error("Export smoke window closed before completion."));
    }
    if (hSmoke.requested && !hSmokeFinished) {
      failHSmoke(new Error("Research Table smoke window closed before completion."));
    }
    if (workdeskPersistenceSmoke.requested && !workdeskPersistenceSmokeFinished) {
      failWorkdeskPersistenceSmoke(new Error("Research Table persistence smoke window closed before completion."));
    }
    if (h5Smoke.requested && !h5SmokeFinished) {
      failH5Smoke(new Error("Reviewer smoke window closed before completion."));
    }
    if (gSmoke.requested && !gSmokeFinished) {
      failGSmoke(new Error("G smoke window closed before completion."));
    }
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  return window;
}

function openMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    return;
  }

  mainWindow = createMainWindow();
}

const AUTOSAVE_QUIT_TIMEOUT_MS = 15_000;
let mainWindowCloseGuard: WindowCloseFlushGuard | null = null;

function requestRendererAutosaveFlush(window: BrowserWindow): Promise<boolean> {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return Promise.resolve(true);
  const requestId = `autosave-quit-${Date.now()}-${autosaveQuitSequence++}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAutosaveQuit.delete(requestId);
      resolve(false);
    }, AUTOSAVE_QUIT_TIMEOUT_MS);
    pendingAutosaveQuit.set(requestId, { resolve, timer });
    try {
      window.webContents.send(AUTOSAVE_FLUSH_REQUEST_CHANNEL, { requestId });
    } catch {
      clearTimeout(timer);
      pendingAutosaveQuit.delete(requestId);
      resolve(false);
    }
  });
}

const autosaveShutdown = new AutosaveShutdownCoordinator({
  requestFlush: async () => {
    const window = mainWindow;
    // While a window is being replaced, everything was saved just before and the new page is still loading.
    const autosaveFlushed = window === null || window.isDestroyed() || frameRestarter.busy()
      ? true
      : await requestRendererAutosaveFlush(window);
    if (!autosaveFlushed) return false;
    await documentHistory.flush();
    // Backup: one budgeted Sync per folder with unsent saves (F16). It never
    // blocks quitting beyond its budget and never fails the shutdown.
    await backupSync?.shutdown().catch(() => undefined);
    // before-quit is the real awaitable lifecycle boundary. The manager first
    // requests graceful sidecar shutdown and escalates only after its bound.
    try {
      await reviewerProcessManager?.shutdown();
      return true;
    } catch {
      backupSync?.resume();
      return false;
    }
  },
  quit: () => {
    // The quit handshake already flushed; the window close that follows must not ask again.
    mainWindowCloseGuard?.allowClose();
    // Silently, before app.quit closes every window: a child closed by the quit must not look like the person's close.
    exoWindows.closeAll();
    app.quit();
  },
  onFailure: () => {
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.focus();
  }
});

// Electron's before-quit event is the awaitable main/renderer boundary. The
// renderer flushes DocumentSession saves here; beforeunload is intentionally
// not used because its async work is not reliable.
app.on("before-quit", (event) => autosaveShutdown.beforeQuit(event));

void app.whenReady().then(async () => {
  if (app.isPackaged) {
    const configuration = await ensureNdlocrConfiguration(
      getDesktopConfigurationPaths().ndlocrConfigPath,
      process.resourcesPath,
      resolveComponentsDirectory(process.env.LOCALAPPDATA) ?? process.resourcesPath,
    );
    if (configuration.status === "conflict" || configuration.status === "invalid") {
      console.warn("MAGINALIA_NDLOCR_CONFIGURATION_REQUIRES_ATTENTION", configuration.message);
    } else if (configuration.status === "migrated") {
      console.info("MAGINALIA_NDLOCR_LEGACY_CONFIGURATION_MIGRATED", configuration.backupPath);
    }
  }
  try {
    firstRunOnLaunch = await shouldOpenFirstRunSetup();
  } catch (error: unknown) {
    // A damaged first-run journal must not prevent readable existing user data from opening.
    firstRunOnLaunch = false;
    console.error("MAGINALIA_FIRST_RUN_JOURNAL_UNAVAILABLE", error);
  }
  if (!smokeMode || brandProgressSmoke) {
    updateStartupProgress(`${PRODUCT_DISPLAY_NAME} を起動しています`, 0.08);
    startStartupProgressWindow(140);
    if (process.platform === "darwin") {
      const dockIcon = resolveBrandAsset("logo.png");
      if (dockIcon !== null) app.dock?.setIcon(dockIcon);
    }
  }
  try {
    await projectPathStore.ensureDefaultCreationParentPlaceholder();
  } catch {
    // A malformed/unreadable app-local record is preserved for recovery.
    console.error("MAGINALIA_PROJECT_PATH_SETTINGS_NOT_INITIALIZED");
  }
  if (!smokeMode || brandProgressSmoke) updateStartupProgress("Research Table の保存情報を確認しています", 0.28);
  installNativeApplicationMenu([]);
  registerMarkdownIpc();
  if (!smokeMode || brandProgressSmoke) updateStartupProgress("作業環境を準備しています", 0.52);
  modHostReady = modHost.start().catch((error: unknown) => {
    console.error("MAGINALIA_MOD_START_FAILED", error);
    return modHost.snapshot();
  });
  if (!smokeMode || brandProgressSmoke) updateStartupProgress("編集画面を読み込んでいます", 0.72);
  openMainWindow();
  app.on("activate", openMainWindow);
});

app.on("will-quit", () => {
  // Normally shutdown completed in the before-quit coordinator. This is a
  // final best-effort guard for platform-forced paths; it never starts one.
  if (startupProgressTimer !== null) {
    clearTimeout(startupProgressTimer);
    startupProgressTimer = null;
  }
  startupProgressReadiness.abort();
  cleanupStartupProgressWindowListeners();
  if (reviewerProcessManager !== undefined) void reviewerProcessManager.shutdown();
  void modHost.dispose();
  unregisterMarkdownIpc();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
}
