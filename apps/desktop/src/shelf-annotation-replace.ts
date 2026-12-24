/**
 * Replace one Shelf annotation in place while its committed write journal keeps matching the file.
 *
 * Used for every legitimate change after the original commit: a provenance supplement (REV-48), a
 * correction made in the Reviewer (REV-58) and a direct correction of a quotation that has no
 * Reviewer record (SHC-07). The caller holds the Shelf write section.
 */
import { createHash } from "node:crypto";
import {
  updateCommittedShelfAnnotationDigest,
  type ShelfWriteJournalRecord
} from "./shelf-write-coordination.js";
import { replaceShelfFileIfUnchanged } from "./shelf-write-core.js";

export interface ReplaceShelfAnnotationOptions {
  readonly filename: string;
  /** SHA-256 (hex) of the bytes the new contents were derived from. */
  readonly expectedSha256: string;
  readonly contents: Buffer;
  /** Throws when the Shelf lease or layout is no longer the one the caller started with. */
  readonly guard: () => Promise<void>;
  /** The journal of the original write. Absent when there is none to keep in step. */
  readonly journal?: {
    readonly record: ShelfWriteJournalRecord;
    readonly shelfRoot: string;
    readonly expectedShelfId: string;
    readonly coordinationRoot: string;
  };
  /** Extra write (the Book of a supplement) between the journal and the annotation; false refuses. */
  readonly beforeReplace?: () => Promise<boolean>;
}

export type ReplaceShelfAnnotationResult =
  | { readonly state: "replaced" | "same"; readonly sha256: string }
  | { readonly state: "conflict" }
  | { readonly state: "refused" };

/**
 * Order: repoint the journal (a failure there writes nothing), then `beforeReplace`, then the
 * annotation. The replace is conditional on the bytes read and the journal restore is a
 * compare-and-swap. A refusal or I/O failure restores the journal and is a conflict; only a lost
 * lease or layout throws. A crash after the repoint leaves a journal whose `previousAnnotationDigest`
 * still accepts the file on disk, and the next attempt repoints it again from its current value.
 */
export async function replaceShelfAnnotationUnderJournal(
  options: ReplaceShelfAnnotationOptions
): Promise<ReplaceShelfAnnotationResult> {
  const { journal } = options;
  const oldDigest = `sha256:${options.expectedSha256}`;
  const sha256 = createHash("sha256").update(options.contents).digest("hex");
  const newDigest = `sha256:${sha256}`;
  if (journal !== undefined && journal.record.state !== "committed") return { state: "conflict" };
  const repoint = (next: string, previous: string | null, expected?: string): Promise<string> =>
    updateCommittedShelfAnnotationDigest({
      shelfRoot: journal!.shelfRoot,
      expectedShelfId: journal!.expectedShelfId,
      coordinationRoot: journal!.coordinationRoot,
      requestId: journal!.record.requestId,
      ...(expected === undefined ? {} : { expectedAnnotationDigest: expected }),
      annotationDigest: next,
      previousAnnotationDigest: previous
    });

  await options.guard();
  let recorded: string | undefined;
  if (journal !== undefined) {
    // The recorded digest may already differ from the file (a user edit since the commit), so it is
    // replaced whatever it is. `previous` is the file about to be replaced.
    try { recorded = await repoint(newDigest, oldDigest); } catch { return { state: "conflict" }; }
  }
  const restoreJournal = async (): Promise<void> => {
    if (recorded === undefined) return;
    try {
      // `previous` becomes the would-be new file, so a replace that did succeed despite the reported
      // failure is still accepted by the recovery check.
      await repoint(recorded === newDigest ? oldDigest : recorded, newDigest, newDigest);
    } catch {
      // Best effort; the next attempt repoints from the journal's current value. Never log text or paths.
      console.warn("MAGINALIA_SHELF_ANNOTATION_JOURNAL_RESTORE_FAILED", { requestId: journal!.record.requestId });
    }
  };

  let state: Awaited<ReturnType<typeof replaceShelfFileIfUnchanged>>;
  try {
    if (options.beforeReplace !== undefined && !await options.beforeReplace()) {
      await restoreJournal();
      return { state: "refused" };
    }
    await options.guard();
    state = await replaceShelfFileIfUnchanged(options.filename, options.expectedSha256, options.contents);
  } catch (error: unknown) {
    // A lost lease or Shelf layout must stop the caller without any further write.
    try { await options.guard(); } catch { throw error; }
    await restoreJournal();
    return { state: "conflict" };
  }
  if (state === "conflict") { await restoreJournal(); return { state: "conflict" }; }
  // The previous digest is no longer needed, so the recovery check is strict again.
  if (recorded !== undefined) try { await repoint(newDigest, null, newDigest); } catch { /* Harmless: both digests stay accepted. */ }
  return { state, sha256 };
}
