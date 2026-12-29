import * as path from "node:path";

/** Fixed resource layout emitted by the Windows runtime staging script. */
export interface PackagedRuntimePaths {
  readonly reviewerExecutable: string;
  readonly contractsDirectory: string;
  readonly pandocExecutable: string;
  readonly tutorialRoot: string;
  readonly noticesDirectory: string;
  readonly manualHtmlPath: string;
  readonly manualPdfPath: string;
  readonly ndlocrRuntimeContract: string;
}

/**
 * Where the installer puts optional downloads (NDLOCR-Lite), outside the installation folder that
 * every update replaces. Same folder as MAGINALIA_COMPONENTS_DIR in packaging/web-install.nsh.
 */
export function resolveComponentsDirectory(localAppData: string | undefined): string | null {
  return localAppData !== undefined && path.isAbsolute(localAppData) ? path.join(localAppData, "MAGINALIA-components") : null;
}

export function resolvePackagedRuntimePaths(resourcesPath: string): PackagedRuntimePaths {
  if (!path.isAbsolute(resourcesPath)) throw new Error("Packaged runtime resource root must be absolute.");
  return Object.freeze({
    reviewerExecutable: path.join(resourcesPath, "reviewer", "marginalia-reviewer.exe"),
    contractsDirectory: path.join(resourcesPath, "contracts"),
    pandocExecutable: path.join(resourcesPath, "pandoc", "pandoc.exe"),
    tutorialRoot: path.join(resourcesPath, "tutorial-sample"),
    noticesDirectory: path.join(resourcesPath, "THIRD-PARTY-NOTICES"),
    manualHtmlPath: path.join(resourcesPath, "manual", "index.html"),
    manualPdfPath: path.join(resourcesPath, "manual", "マニュアル.pdf"),
    ndlocrRuntimeContract: path.join(resourcesPath, "ndlocr-runtime-contract.json"),
  });
}
