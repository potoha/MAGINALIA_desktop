/** Preload exposure of the Project bibliography: `window.maginalia.bibliography` (0.2.13, #57). Pure. */
import { BIBLIOGRAPHY_LOAD_CHANNEL, BIBLIOGRAPHY_SAVE_CHANNEL, type BibliographyLoadResult, type BibliographySaveResult } from "./ipc-contract";
import type { BibliographyFile } from "./schema";

export interface BibliographyPreloadApi {
  load(projectId: string): Promise<BibliographyLoadResult>;
  save(projectId: string, file: BibliographyFile): Promise<BibliographySaveResult>;
}

export type BibliographyInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createBibliographyPreloadApi(invoke: BibliographyInvoke): BibliographyPreloadApi {
  return {
    load: (projectId) => invoke(BIBLIOGRAPHY_LOAD_CHANNEL, { projectId }) as Promise<BibliographyLoadResult>,
    save: (projectId, file) => {
      const { version, overrides, manual } = file;
      return invoke(BIBLIOGRAPHY_SAVE_CHANNEL, { projectId, file: { version, overrides, manual } }) as Promise<BibliographySaveResult>;
    }
  };
}
