import {
  parseD5SmokeMode,
  parseEditorSmokeMode,
  parseExportSmokeMode,
  parseGSmokeMode,
  parseH5SmokeMode,
  parseHSmokeMode,
  parseProjectSmokeMode,
  parseQuotationSmokeMode,
  parseRepositorySmokeMode,
  parseShelfSmokeMode,
  parseWorkdeskPersistenceSmokeMode,
  parseWorkspaceSmokeMode,
  parseWritingSmokeMode
} from "../smoke-mode";

/** Every smoke run the command line can ask for. A normal start asks for none. */
export function readMainSmokeModes(argv: readonly string[]) {
  const quickSmokeMode = argv.includes("--smoke");
  const brandProgressSmoke = argv.includes("--brand-progress-smoke");
  const firstRunSmoke = argv.includes("--first-run-smoke");
  const firstRunRestoreSmoke = argv.includes("--first-run-restore-smoke");
  const settingsSmokeRestore = argv.includes("--smoke-settings-restore");
  const settingsSmokeRequested = argv.includes("--smoke-settings") || settingsSmokeRestore;
  const writingSmoke = parseWritingSmokeMode(argv);
  const editorSmoke = parseEditorSmokeMode(argv);
  const workspaceSmoke = parseWorkspaceSmokeMode(argv);
  const quotationSmoke = parseQuotationSmokeMode(argv);
  const projectSmoke = parseProjectSmokeMode(argv);
  const repositorySmoke = parseRepositorySmokeMode(argv);
  const shelfSmoke = parseShelfSmokeMode(argv);
  const d5Smoke = parseD5SmokeMode(argv);
  const exportSmoke = parseExportSmokeMode(argv);
  const gSmoke = parseGSmokeMode(argv);
  const hSmoke = parseHSmokeMode(argv);
  const h5Smoke = parseH5SmokeMode(argv);
  const workdeskPersistenceSmoke = parseWorkdeskPersistenceSmokeMode(argv);
  // `h` and the quick smokes keep the window hidden.
  const showsWindow = writingSmoke.requested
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
    || firstRunSmoke;
  const smokeMode = showsWindow
    || quickSmokeMode
    || settingsSmokeRequested
    || hSmoke.requested
    || brandProgressSmoke
    || firstRunRestoreSmoke;
  return {
    quickSmokeMode, brandProgressSmoke, firstRunSmoke, firstRunRestoreSmoke, settingsSmokeRequested, settingsSmokeRestore,
    writingSmoke, editorSmoke, workspaceSmoke, quotationSmoke, projectSmoke, repositorySmoke, shelfSmoke, d5Smoke,
    exportSmoke, gSmoke, hSmoke, h5Smoke, workdeskPersistenceSmoke, showsWindow, smokeMode
  };
}

export type MainSmokeModes = ReturnType<typeof readMainSmokeModes>;

/** The `smoke` query the renderer starts with, or undefined when the page starts as usual. */
export function smokePageQuery(modes: MainSmokeModes): { readonly smoke: string } | undefined {
  const restoring = (name: string, restore: boolean | undefined) => ({ smoke: restore ? `${name}-restore` : name });
  // The externally driven editor smoke reuses the writing-smoke renderer path (direct Open of the fixture).
  if (modes.writingSmoke.requested || modes.editorSmoke.requested) return { smoke: "writing" };
  if (modes.workspaceSmoke.requested) return { smoke: "workspace" };
  if (modes.projectSmoke.requested) return restoring("project", modes.projectSmoke.restore);
  if (modes.quotationSmoke.requested) return { smoke: "quotation" };
  if (modes.repositorySmoke.requested) return { smoke: "repository" };
  if (modes.shelfSmoke.requested) return { smoke: "shelf" };
  if (modes.d5Smoke.requested) return restoring("d5", modes.d5Smoke.restore);
  if (modes.exportSmoke.requested) return { smoke: "export" };
  if (modes.h5Smoke.requested) return { smoke: "h5" };
  if (modes.hSmoke.requested) return restoring(modes.hSmoke.acceptance ? "h-acceptance" : "h", modes.hSmoke.restore);
  if (modes.gSmoke.requested) return restoring("g", modes.gSmoke.restore);
  return undefined;
}
