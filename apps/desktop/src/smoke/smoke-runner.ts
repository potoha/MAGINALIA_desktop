import { app, type BrowserWindow, type WebContents } from "electron";
import * as path from "node:path";
import type { ConfiguredPrivateShelf } from "../configured-private-shelf";
import { runD5RestoreSmoke, runD5Smoke } from "../d5-smoke";
import { runExportSmoke } from "../export-smoke";
import { runFirstRunRestoreSmoke, runFirstRunSmoke } from "../first-run-smoke";
import { runGRestoreSmoke, runGSmoke } from "../g-smoke";
import { runHNavigationAcceptanceSmoke, runHSmoke } from "../h-smoke";
import { runH5Smoke } from "../h5-smoke";
import type { LibraryService } from "../library-service";
import type { ProjectService } from "../project-service";
import { runProjectRestoreSmoke, runProjectSmoke } from "../project-smoke";
import { runQuotationSmoke } from "../quotation-smoke";
import type { LocalRepositoryService } from "../repository-service";
import { runRepositorySmoke } from "../repository-smoke";
import type { ReviewerProcessManager } from "../reviewer-process-manager";
import type { ReviewerViewController } from "../reviewer-view-controller";
import { createSecureWebPreferences } from "../security";
import { runSettingsSmoke } from "../settings-smoke";
import { runShelfSmoke } from "../shelf-smoke";
import { runWorkdeskPersistenceSmoke } from "../workdesk-persistence-smoke";
import type { WorkdeskService } from "../workdesk-service";
import { runWorkspaceSmoke } from "../workspace-smoke";
import { runWritingSmoke } from "../writing-smoke";
import type { MainSmokeModes } from "./smoke-modes";

/** What the smoke pickers in main.ts counted and were told; the h and persistence runs read it. */
export interface SmokePickerState {
  persistencePickerCalls: number;
  hWorkdeskPickerCalls: number;
  hProjectPickerCalls: number;
  hRegistrationPrompts: number;
  hWorkdeskRoot: string | null;
  hProjectRoot: string | null;
  readonly hProjectRoots: string[];
}

export function createSmokePickerState({ hSmoke }: MainSmokeModes): SmokePickerState {
  return {
    persistencePickerCalls: 0,
    hWorkdeskPickerCalls: 0,
    hProjectPickerCalls: 0,
    hRegistrationPrompts: 0,
    hWorkdeskRoot: hSmoke.acceptance ? hSmoke.rootPath ?? null : null,
    hProjectRoot: hSmoke.acceptance ? hSmoke.projectRootPath ?? null : null,
    hProjectRoots: []
  };
}

export interface SmokeRunnerDependencies {
  readonly modes: MainSmokeModes;
  readonly pickers: SmokePickerState;
  readonly applicationName: string;
  readonly userDataPath: string;
  readonly workdeskPathStorePath: string;
  readonly preloadPath: string;
  readonly workdesks: WorkdeskService;
  readonly repositories: LocalRepositoryService;
  readonly projects: ProjectService;
  readonly libraryService: LibraryService;
  readonly modsDirectory: () => string;
  readonly reviewer: () => ReviewerProcessManager;
  readonly reviewerView: () => ReviewerViewController;
  readonly reviewerWebContents: () => WebContents | undefined;
  readonly configuredShelf: () => ConfiguredPrivateShelf;
}

export interface SmokeRunner {
  /** Starts the requested run in the new main window, or does nothing on a normal start. */
  attach(window: BrowserWindow): void;
  /** The page could not be loaded. */
  rendererLoadFailed(error: unknown): void;
  windowClosed(): void;
}

interface SmokeRun {
  /** Printed before `_FAILED` and `_OK`. */
  readonly marker: string;
  readonly name: string;
  /** Why the run cannot start, when a fixture is missing. */
  readonly missing: string | false;
  readonly start: (window: BrowserWindow) => Promise<void>;
  readonly failOnUnresponsive?: boolean;
  readonly failOnConsoleError?: boolean;
  /** Only `did-fail-load` fails this run, not a rejected `loadFile`. */
  readonly ignoresLoadRejection?: boolean;
  readonly succeeded?: () => void;
  readonly exitFailed?: () => void;
}

export function createSmokeRunner(dependencies: SmokeRunnerDependencies): SmokeRunner {
  const { modes, pickers, userDataPath } = dependencies;
  const expectedUserData = process.env.MAGINALIA_SMOKE_EXPECTED_USER_DATA;
  const run = requestedRun();
  let finished = false;

  function fail(error: unknown): void {
    if (run === null || finished) return;
    finished = true;
    console.error(`${run.marker}_FAILED ${error instanceof Error ? error.message : String(error)}`);
    (run.exitFailed ?? (() => app.exit(1)))();
  }

  function complete(): void {
    if (run === null || finished) return;
    finished = true;
    if (run.succeeded !== undefined) return run.succeeded();
    console.log(`${run.marker}_OK`);
    app.quit();
  }

  /** Checked before the page loads. */
  function insecurePreferences(): string | false {
    const security = createSecureWebPreferences(dependencies.preloadPath);
    return (!security.contextIsolation || security.nodeIntegration || !security.sandbox)
      && "Repository smoke security preferences are not strict.";
  }

  /** The one requested run. Settings comes before writing: it needs the writing fixture as well. */
  function requestedRun(): SmokeRun | null {
    const { workdeskPersistenceSmoke, settingsSmokeRequested, settingsSmokeRestore, writingSmoke, workspaceSmoke, projectSmoke,
      quotationSmoke, repositorySmoke, shelfSmoke, d5Smoke, exportSmoke, h5Smoke, hSmoke, gSmoke } = modes;
    const strict = { failOnUnresponsive: true, failOnConsoleError: true } as const;
    if (workdeskPersistenceSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_WORKDESK_PERSISTENCE",
      name: "Research Table persistence smoke",
      missing: !workdeskPersistenceSmoke.rootPath && "The Research Table persistence fixture path was not provided.",
      start: (window) => runWorkdeskPersistenceSmoke({
        window,
        rootPath: workdeskPersistenceSmoke.rootPath!,
        userDataPath,
        expectedUserDataPath: expectedUserData,
        restore: workdeskPersistenceSmoke.restore === true,
        pickerInvocationCount: () => pickers.persistencePickerCalls
      }),
      ignoresLoadRejection: true,
      succeeded: () => {
        const stage = workdeskPersistenceSmoke.restore ? "restore" : "first-run";
        console.log(`MAGINALIA_ELECTRON_WORKDESK_PERSISTENCE_OK appName=${JSON.stringify(dependencies.applicationName)} stage=${stage} pickerCalls=${pickers.persistencePickerCalls} userData=${JSON.stringify(userDataPath)} pathStore=${JSON.stringify(dependencies.workdeskPathStorePath)}`);
        app.quit();
      }
    };
    if (settingsSmokeRequested) return {
      marker: "MAGINALIA_SETTINGS_SMOKE",
      name: "Settings smoke",
      missing: !writingSmoke.filePath && "The Settings smoke requires the writing smoke fixture path.",
      start: (window) => runSettingsSmoke(window, settingsSmokeRestore),
      failOnUnresponsive: true,
      succeeded: () => {
        console.log("MAGINALIA_SETTINGS_SMOKE_OK");
        app.exit(0);
      }
    };
    if (writingSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_WRITING_SMOKE",
      name: "Writing smoke",
      missing: !writingSmoke.filePath && "The writing smoke fixture path was not provided.",
      start: (window) => runWritingSmoke(window, writingSmoke.filePath!),
      ...strict
    };
    if (workspaceSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_WORKSPACE_SMOKE",
      name: "Workspace smoke",
      missing: !workspaceSmoke.rootPath && "The workspace smoke fixture root was not provided.",
      start: (window) => runWorkspaceSmoke(window, workspaceSmoke.rootPath!),
      ...strict
    };
    if (projectSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_PROJECT_SMOKE",
      name: "Project smoke",
      missing: !projectSmoke.rootPath && "The project smoke fixture root was not provided.",
      start: (window) => projectSmoke.restore
        ? runProjectRestoreSmoke(window, projectSmoke.rootPath!)
        : runProjectSmoke(window, projectSmoke.rootPath!),
      ...strict
    };
    if (quotationSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_QUOTATION_SMOKE",
      name: "Quotation smoke",
      missing: (!quotationSmoke.documentRoot || !quotationSmoke.libraryRoot) && "The quotation smoke fixture roots were not provided.",
      start: (window) => runQuotationSmoke(window, quotationSmoke.documentRoot!, quotationSmoke.libraryRoot!),
      ...strict
    };
    if (repositorySmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_REPOSITORY_SMOKE",
      name: "Repository smoke",
      missing: (!repositorySmoke.rootPath && "The repository smoke fixture root was not provided.") || insecurePreferences(),
      start: (window) => runRepositorySmoke(window, repositorySmoke.rootPath!),
      ...strict
    };
    if (shelfSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_SHELF_SMOKE",
      name: "Shelf smoke",
      missing: !shelfSmoke.rootPath && "The Shelf smoke fixture root was not provided.",
      start: (window) => runShelfSmoke(window, shelfSmoke.rootPath!),
      ...strict
    };
    if (d5Smoke.requested) return {
      marker: "MAGINALIA_ELECTRON_D5_SMOKE",
      name: "D.5 smoke",
      missing: !d5Smoke.rootPath && "The D.5 smoke fixture root was not provided.",
      start: (window) => d5Smoke.restore
        ? runD5RestoreSmoke(window, d5Smoke.rootPath!, dependencies.modsDirectory())
        : runD5Smoke(window, d5Smoke.rootPath!, dependencies.modsDirectory()),
      ...strict
    };
    if (exportSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_EXPORT_SMOKE",
      name: "Export smoke",
      missing: !exportSmoke.rootPath && "The Export smoke fixture root was not provided.",
      start: async (window) => {
        const openedShelf = await dependencies.libraryService.openPrivateShelfForOwner(window.webContents, path.join(exportSmoke.rootPath!, "private-shelf"));
        if (openedShelf.kind !== "opened") throw new Error("The Export smoke canonical Private Shelf could not be opened.");
        await runExportSmoke(window, exportSmoke.rootPath!);
      },
      ...strict
    };
    if (h5Smoke.requested) return {
      marker: "MAGINALIA_ELECTRON_H5_SMOKE",
      name: "Reviewer smoke",
      missing: false,
      start: (window) => runH5Smoke({
        reviewer: dependencies.reviewer(),
        reviewerView: dependencies.reviewerView(),
        userDataPath,
        owner: window.webContents,
        configuredShelf: dependencies.configuredShelf(),
        libraryService: dependencies.libraryService,
        notifyReviewerApproval: async (annotationId) => {
          const reviewerWebContents = dependencies.reviewerWebContents();
          if (reviewerWebContents === undefined || reviewerWebContents.isDestroyed()) {
            throw new Error("The embedded Reviewer WebContents is unavailable to the smoke harness.");
          }
          await reviewerWebContents.executeJavaScript(`window.notifyDesktopShelfApproval(${JSON.stringify(annotationId)})`);
        }
      }),
      // The run prints its own result.
      succeeded: () => app.quit(),
      // H.5 may already own Python. Stop it through the production graceful path
      // before failing the smoke process, rather than using immediate app.exit.
      exitFailed: () => { void dependencies.reviewer().shutdown().finally(() => app.exit(1)); }
    };
    if (hSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_H_SMOKE",
      name: "Research Table smoke",
      missing: (!hSmoke.rootPath || (hSmoke.acceptance === true && !hSmoke.projectRootPath))
        && "The Research Table smoke root or acceptance Project root was not provided.",
      start: (window) => {
        const counts = {
          workdeskPickerInvocationCount: () => pickers.hWorkdeskPickerCalls,
          projectPickerInvocationCount: () => pickers.hProjectPickerCalls,
          registrationPromptInvocationCount: () => pickers.hRegistrationPrompts
        };
        return hSmoke.acceptance
          ? runHNavigationAcceptanceSmoke({
            window,
            workdeskRoot: hSmoke.rootPath!,
            projectRoot: hSmoke.projectRootPath!,
            restore: hSmoke.restore === true,
            workdesks: dependencies.workdesks,
            ...counts
          })
          : runHSmoke({
            window,
            fixtureRoot: hSmoke.rootPath!,
            restore: hSmoke.restore === true,
            workdesks: dependencies.workdesks,
            repositories: dependencies.repositories,
            projects: dependencies.projects,
            ...counts,
            rememberWorkdeskRoot: (rootPath) => { pickers.hWorkdeskRoot = rootPath; },
            rememberProjectRoot: (rootPath) => { pickers.hProjectRoots.push(rootPath); }
          });
      },
      failOnUnresponsive: true
    };
    if (gSmoke.requested) return {
      marker: "MAGINALIA_ELECTRON_G_SMOKE",
      name: "G smoke",
      missing: !gSmoke.rootPath && "The G smoke fixture root was not provided.",
      start: (window) => gSmoke.restore ? runGRestoreSmoke(window) : runGSmoke(window, gSmoke.rootPath!),
      ...strict
    };
    return null;
  }

  function attachRun(window: BrowserWindow, requested: SmokeRun): void {
    if (requested.missing !== false) return fail(new Error(requested.missing));
    const contents = window.webContents;
    contents.once("did-finish-load", () => void requested.start(window).then(complete, fail));
    contents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
      if (isMainFrame) fail(new Error(`Renderer load failed (${errorCode}): ${errorDescription}`));
    });
    contents.on("preload-error", (_event, preloadPath, error) => fail(new Error(`Preload failed (${preloadPath}): ${error.message}`)));
    contents.on("render-process-gone", (_event, details) => fail(new Error(`Renderer process exited: ${details.reason}`)));
    if (requested.failOnUnresponsive) contents.on("unresponsive", () => fail(new Error("Renderer became unresponsive.")));
    if (requested.failOnConsoleError) {
      contents.on("console-message", (event) => {
        if (event.level === "error") fail(new Error(`Renderer console error at ${event.sourceId}:${event.lineNumber}: ${event.message}`));
      });
    }
  }

  /** The two first-run smokes end the process themselves through `exit`. */
  function attachFirstRun(window: BrowserWindow): void {
    const marker = modes.firstRunSmoke ? "MAGINALIA_FIRST_RUN_SMOKE_FAILED" : "MAGINALIA_FIRST_RUN_RESTORE_SMOKE_FAILED";
    const failFirstRun = (message: string) => {
      console.error(`${marker} ${message}`);
      app.exit(1);
    };
    const workdeskRoot = process.env.MAGINALIA_FIRST_RUN_SMOKE_WORKDESK ?? "";
    const common = { window, workdeskRoot, userDataRoot: userDataPath, expectedUserDataRoot: expectedUserData, exit: (code: number) => app.exit(code) };
    let start: () => Promise<void>;
    if (modes.firstRunSmoke) {
      const shelfRoot = process.env.MAGINALIA_FIRST_RUN_SMOKE_SHELF ?? "";
      const downloadsRoot = process.env.MAGINALIA_FIRST_RUN_SMOKE_DOWNLOADS ?? "";
      if (!workdeskRoot || !shelfRoot || !downloadsRoot) return failFirstRun("Temporary Research Table, Shelf, or Downloads path was not provided.");
      start = () => runFirstRunSmoke({ ...common, shelfRoot, downloadsRoot, outputDirectory: process.env.MAGINALIA_FIRST_RUN_SMOKE_OUTPUT ?? app.getPath("temp") });
    } else {
      if (!workdeskRoot) return failFirstRun("Temporary Research Table path was not provided.");
      start = () => runFirstRunRestoreSmoke(common);
    }
    window.webContents.once("did-finish-load", () => void start().catch((error: unknown) => failFirstRun(error instanceof Error ? error.message : String(error))));
    window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
      if (isMainFrame) failFirstRun(`Renderer load ${errorCode}: ${errorDescription}`);
    });
    if (modes.firstRunSmoke) window.webContents.on("render-process-gone", (_event, details) => failFirstRun(`Renderer process exited: ${details.reason}`));
  }

  /** `--smoke`: the page loads in the requested profile. Also used on the packaged app. */
  function attachQuick(window: BrowserWindow): void {
    const failQuick = (message: string) => {
      console.error(`MAGINALIA_ELECTRON_SMOKE_FAILED ${message}`);
      app.exit(1);
    };
    window.webContents.once("did-finish-load", () => {
      if (expectedUserData && path.resolve(userDataPath) !== path.resolve(expectedUserData)) {
        failQuick("Electron did not use the requested isolated userData directory");
        return;
      }
      console.log(`MAGINALIA_ELECTRON_SMOKE_OK userData=${JSON.stringify(userDataPath)}`);
      app.quit();
    });
    window.webContents.once("did-fail-load", (_event, errorCode, errorDescription) => failQuick(`renderer load ${errorCode}: ${errorDescription}`));
    window.webContents.once("preload-error", (_event, preloadPath, error) => failQuick(`preload ${preloadPath}: ${error.message}`));
    window.webContents.once("render-process-gone", (_event, details) => failQuick(`renderer process ${details.reason} (exit ${details.exitCode})`));
    window.webContents.once("unresponsive", () => failQuick("renderer became unresponsive"));
  }

  return {
    attach: (window) => {
      if (modes.firstRunSmoke || modes.firstRunRestoreSmoke) attachFirstRun(window);
      else if (run !== null) attachRun(window, run);
      else if (modes.quickSmokeMode) attachQuick(window);
    },
    rendererLoadFailed: (error) => {
      if (run !== null) {
        if (!run.ignoresLoadRejection) fail(error);
      }
      else if (modes.quickSmokeMode) app.exit(1);
    },
    windowClosed: () => fail(new Error(`${run?.name} window closed before completion.`))
  };
}
