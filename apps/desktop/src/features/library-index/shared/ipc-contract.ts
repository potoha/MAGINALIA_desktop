/**
 * IPC of the Library Index (0.2.15, #45). Requests carry a query and the open projectId only; no path crosses.
 * Results carry Project-relative paths (with `/`) and opaque Project keys, never a Project root.
 */
import type { IndexEntry, IndexEntryKind, IndexSourceStatus } from "./model";

export const LIBRARY_INDEX_SEARCH_CHANNEL = "maginalia:library-index:search";
export const LIBRARY_INDEX_REBUILD_CHANNEL = "maginalia:library-index:rebuild";

export interface LibraryIndexSummary {
  readonly builtAt: string;
  readonly sources: readonly IndexSourceStatus[];
  readonly entries: number;
  /** The key the open Project has in the index (to open its documents), if a Project is open. */
  readonly openProjectKey?: string;
  /** How the index was obtained for this request. */
  readonly origin: "memory" | "cache" | "built" | "rebuilt-after-corruption" | "refreshed";
}

export type LibraryIndexSearchResult =
  | { readonly kind: "ok"; readonly summary: LibraryIndexSummary; readonly results: readonly IndexEntry[]; readonly total: number; readonly counts: Readonly<Partial<Record<IndexEntryKind, number>>> }
  | { readonly kind: "error"; readonly message: string };

export type LibraryIndexRebuildResult =
  | { readonly kind: "ok"; readonly summary: LibraryIndexSummary }
  | { readonly kind: "error"; readonly message: string };
