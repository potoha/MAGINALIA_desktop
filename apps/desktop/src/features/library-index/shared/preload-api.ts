/** Preload exposure of the Library Index: `window.maginalia.libraryIndex` (0.2.15, #45). Pure. */
import { LIBRARY_INDEX_REBUILD_CHANNEL, LIBRARY_INDEX_SEARCH_CHANNEL, type LibraryIndexRebuildResult, type LibraryIndexSearchResult } from "./ipc-contract";

export interface LibraryIndexPreloadApi {
  search(query: string, projectId: string | null): Promise<LibraryIndexSearchResult>;
  rebuild(projectId: string | null): Promise<LibraryIndexRebuildResult>;
}

export type LibraryIndexInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createLibraryIndexPreloadApi(invoke: LibraryIndexInvoke): LibraryIndexPreloadApi {
  return {
    search: (query, projectId) => invoke(LIBRARY_INDEX_SEARCH_CHANNEL, { query: String(query), ...(projectId === null ? {} : { projectId }) }) as Promise<LibraryIndexSearchResult>,
    rebuild: (projectId) => invoke(LIBRARY_INDEX_REBUILD_CHANNEL, projectId === null ? {} : { projectId }) as Promise<LibraryIndexRebuildResult>
  };
}
