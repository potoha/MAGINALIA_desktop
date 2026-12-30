export const WRITING_SMOKE_FLAG = "--smoke-writing";
/** Externally driven editor smoke (0.2.5): opens the fixture on "Open", runs nothing by itself. */
export const EDITOR_SMOKE_FLAG = "--smoke-editor";
export const WORKSPACE_SMOKE_FLAG = "--smoke-workspace";
export const QUOTATION_SMOKE_FLAG = "--smoke-quotation";
export const REPOSITORY_SMOKE_FLAG = "--smoke-repository";
export const PROJECT_SMOKE_FLAG = "--smoke-project";
export const PROJECT_RESTORE_SMOKE_FLAG = "--smoke-project-restore";
export const SHELF_SMOKE_FLAG = "--smoke-shelf";
export const D5_SMOKE_FLAG = "--smoke-d5";
export const D5_RESTORE_SMOKE_FLAG = "--smoke-d5-restore";
export const EXPORT_SMOKE_FLAG = "--smoke-export";
export const G_SMOKE_FLAG = "--smoke-g";
export const G_RESTORE_SMOKE_FLAG = "--smoke-g-restore";
export const H_SMOKE_FLAG = "--smoke-h";
export const H_RESTORE_SMOKE_FLAG = "--smoke-h-restore";
export const H_ACCEPTANCE_SMOKE_FLAG = "--smoke-h-acceptance";
export const H_ACCEPTANCE_RESTORE_SMOKE_FLAG = "--smoke-h-acceptance-restore";
export const H5_SMOKE_FLAG = "--smoke-h5";
export const WORKDESK_PERSISTENCE_SMOKE_FLAG = "--smoke-workdesk-persistence";
export const WORKDESK_PERSISTENCE_RESTORE_SMOKE_FLAG = "--smoke-workdesk-persistence-restore";

export interface WritingSmokeMode {
  readonly requested: boolean;
  readonly filePath?: string;
}

export interface WorkspaceSmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
}

export interface QuotationSmokeMode {
  readonly requested: boolean;
  readonly documentRoot?: string;
  readonly libraryRoot?: string;
}

export interface RepositorySmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
}

export interface ProjectSmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
  readonly restore?: boolean;
}

export interface ShelfSmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
}

export interface D5SmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
  readonly restore?: boolean;
}

export interface ExportSmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
}

export interface GSmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
  readonly restore?: boolean;
}

export interface HSmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
  readonly projectRootPath?: string;
  readonly restore?: boolean;
  readonly acceptance?: boolean;
}

export interface H5SmokeMode {
  readonly requested: boolean;
}

export interface WorkdeskPersistenceSmokeMode {
  readonly requested: boolean;
  readonly rootPath?: string;
  readonly restore?: boolean;
}

export function parseWritingSmokeMode(args: readonly string[]): WritingSmokeMode {
  const flagIndex = args.indexOf(WRITING_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };

  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, filePath: candidate };
}

export function parseWorkspaceSmokeMode(args: readonly string[]): WorkspaceSmokeMode {
  const flagIndex = args.indexOf(WORKSPACE_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };

  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseQuotationSmokeMode(args: readonly string[]): QuotationSmokeMode {
  const flagIndex = args.indexOf(QUOTATION_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };

  const documentRoot = args[flagIndex + 1];
  const libraryRoot = args[flagIndex + 2];
  if (!documentRoot || documentRoot.startsWith("--")) return { requested: true };
  if (!libraryRoot || libraryRoot.startsWith("--")) {
    return { requested: true, documentRoot };
  }
  return { requested: true, documentRoot, libraryRoot };
}

export function parseRepositorySmokeMode(args: readonly string[]): RepositorySmokeMode {
  const flagIndex = args.indexOf(REPOSITORY_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };

  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseProjectSmokeMode(args: readonly string[]): ProjectSmokeMode {
  const restoreIndex = args.indexOf(PROJECT_RESTORE_SMOKE_FLAG);
  if (restoreIndex >= 0) {
    const candidate = args[restoreIndex + 1];
    if (!candidate || candidate.startsWith("--")) return { requested: true, restore: true };
    return { requested: true, restore: true, rootPath: candidate };
  }
  const flagIndex = args.indexOf(PROJECT_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };
  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseShelfSmokeMode(args: readonly string[]): ShelfSmokeMode {
  const flagIndex = args.indexOf(SHELF_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };

  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseD5SmokeMode(args: readonly string[]): D5SmokeMode {
  const restoreIndex = args.indexOf(D5_RESTORE_SMOKE_FLAG);
  if (restoreIndex >= 0) {
    const candidate = args[restoreIndex + 1];
    if (!candidate || candidate.startsWith("--")) return { requested: true, restore: true };
    return { requested: true, restore: true, rootPath: candidate };
  }
  const flagIndex = args.indexOf(D5_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };
  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseExportSmokeMode(args: readonly string[]): ExportSmokeMode {
  const flagIndex = args.indexOf(EXPORT_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };

  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseGSmokeMode(args: readonly string[]): GSmokeMode {
  const restoreIndex = args.indexOf(G_RESTORE_SMOKE_FLAG);
  if (restoreIndex >= 0) {
    const candidate = args[restoreIndex + 1];
    if (!candidate || candidate.startsWith("--")) return { requested: true, restore: true };
    return { requested: true, restore: true, rootPath: candidate };
  }
  const flagIndex = args.indexOf(G_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };
  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseHSmokeMode(args: readonly string[]): HSmokeMode {
  const acceptanceRestoreIndex = args.indexOf(H_ACCEPTANCE_RESTORE_SMOKE_FLAG);
  if (acceptanceRestoreIndex >= 0) {
    return {
      requested: true,
      restore: true,
      acceptance: true,
      ...(args[acceptanceRestoreIndex + 1] && !args[acceptanceRestoreIndex + 1]!.startsWith("--")
        ? { rootPath: args[acceptanceRestoreIndex + 1] } : {}),
      ...(args[acceptanceRestoreIndex + 2] && !args[acceptanceRestoreIndex + 2]!.startsWith("--")
        ? { projectRootPath: args[acceptanceRestoreIndex + 2] } : {}),
    };
  }
  const acceptanceIndex = args.indexOf(H_ACCEPTANCE_SMOKE_FLAG);
  if (acceptanceIndex >= 0) {
    return {
      requested: true,
      acceptance: true,
      ...(args[acceptanceIndex + 1] && !args[acceptanceIndex + 1]!.startsWith("--")
        ? { rootPath: args[acceptanceIndex + 1] } : {}),
      ...(args[acceptanceIndex + 2] && !args[acceptanceIndex + 2]!.startsWith("--")
        ? { projectRootPath: args[acceptanceIndex + 2] } : {}),
    };
  }
  const restoreIndex = args.indexOf(H_RESTORE_SMOKE_FLAG);
  if (restoreIndex >= 0) {
    const candidate = args[restoreIndex + 1];
    if (!candidate || candidate.startsWith("--")) return { requested: true, restore: true };
    return { requested: true, restore: true, rootPath: candidate };
  }
  const flagIndex = args.indexOf(H_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };
  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

export function parseH5SmokeMode(args: readonly string[]): H5SmokeMode {
  return { requested: args.includes(H5_SMOKE_FLAG) };
}

export function parseWorkdeskPersistenceSmokeMode(args: readonly string[]): WorkdeskPersistenceSmokeMode {
  const restoreIndex = args.indexOf(WORKDESK_PERSISTENCE_RESTORE_SMOKE_FLAG);
  if (restoreIndex >= 0) {
    const candidate = args[restoreIndex + 1];
    if (!candidate || candidate.startsWith("--")) return { requested: true, restore: true };
    return { requested: true, restore: true, rootPath: candidate };
  }
  const flagIndex = args.indexOf(WORKDESK_PERSISTENCE_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };
  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, rootPath: candidate };
}

/** `--smoke-editor <fixture>`: an isolated, externally driven run (Playwright) that opens the fixture on Open. */
export function parseEditorSmokeMode(args: readonly string[]): WritingSmokeMode {
  const flagIndex = args.indexOf(EDITOR_SMOKE_FLAG);
  if (flagIndex < 0) return { requested: false };
  const candidate = args[flagIndex + 1];
  if (!candidate || candidate.startsWith("--")) return { requested: true };
  return { requested: true, filePath: candidate };
}
