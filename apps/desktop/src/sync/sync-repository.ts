/**
 * Local repository reads and the one local write Sync performs
 * (fast-forward of `main`). #65 S6/S7: SYNC-20, SYNC-26, SYNC-27, SYNC-28.
 *
 * Callers hold the History operation lock (`withLocalHistoryOperation`)
 * around every function here, so none of them races a checkpoint.
 */

import { promises as nodeFs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";

import { MAIN_REF, SYNC_TRACKING_REF } from "../repository-local-history.js";
import type { FetchedRelation } from "./sync-decision.js";
import { SyncFailure } from "./sync-redaction.js";

const fs = { promises: nodeFs };
const SHA1 = /^[0-9a-f]{40}$/;

export async function readMain(rootReal: string): Promise<string> {
  const head = await git.resolveRef({ fs, dir: rootReal, ref: MAIN_REF }).catch(() => null);
  if (!head || !SHA1.test(head)) throw new SyncFailure("local-history");
  return head;
}

export async function readTracking(rootReal: string): Promise<string | null> {
  const head = await git.resolveRef({ fs, dir: rootReal, ref: SYNC_TRACKING_REF }).catch(() => null);
  return head && SHA1.test(head) ? head : null;
}

/**
 * Ancestry of local `main` against a fetched remote head. Read-only.
 * `remoteHead` null means the remote repository is empty.
 */
export async function computeRelation(rootReal: string, localHead: string, remoteHead: string | null): Promise<FetchedRelation> {
  if (remoteHead === null) return "remote-empty";
  if (localHead === remoteHead) return "equal";
  const isDescendant = (oid: string, ancestor: string) =>
    git.isDescendent({ fs, dir: rootReal, oid, ancestor, depth: -1 }).catch(() => false);
  if (await isDescendant(localHead, remoteHead)) return "ahead";
  if (await isDescendant(remoteHead, localHead)) return "behind";
  return "diverged";
}

/**
 * Tracked files whose working copy differs from `main` (modified or deleted).
 * Untracked files are reported separately; neither is changed.
 */
export async function workingTreeChanges(rootReal: string): Promise<{ modified: number; untracked: number }> {
  const matrix = await git.statusMatrix({ fs, dir: rootReal, ref: MAIN_REF });
  let modified = 0;
  let untracked = 0;
  for (const [, head, workdir] of matrix) {
    if (head === 0 && workdir === 2) untracked += 1;
    else if (head === 1 && workdir !== 1) modified += 1;
  }
  return { modified, untracked };
}

/**
 * Fast-forward local `main` to `target`, updating the working tree and index.
 * Refuses (and changes nothing) unless:
 *   - local `main` is still `expectedLocal`,
 *   - `target` descends from `expectedLocal` (a true fast-forward),
 *   - no tracked file has unsaved/uncheckpointed changes, and
 *   - no untracked file would be overwritten.
 * Returns false when it refused because of local changes ("wait for save").
 */
export async function fastForwardMain(rootReal: string, expectedLocal: string, target: string): Promise<boolean> {
  if (!SHA1.test(expectedLocal) || !SHA1.test(target)) throw new SyncFailure("local-history");
  if (await readMain(rootReal) !== expectedLocal) throw new SyncFailure("local-history");
  const isFastForward = await git.isDescendent({ fs, dir: rootReal, oid: target, ancestor: expectedLocal, depth: -1 });
  if (!isFastForward) throw new SyncFailure("local-history");

  const changes = await workingTreeChanges(rootReal);
  if (changes.modified > 0) return false;
  // Any path the fast-forward would newly create must not exist on disk yet
  // (covers ignored files and case-insensitive file systems).
  const current = new Set(await git.listFiles({ fs, dir: rootReal, ref: expectedLocal }));
  for (const path of await git.listFiles({ fs, dir: rootReal, ref: target })) {
    if (current.has(path)) continue;
    try {
      await nodeFs.lstat(join(rootReal, ...path.split("/")));
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ENOTDIR") return false;
    }
  }

  await git.writeRef({ fs, dir: rootReal, ref: MAIN_REF, value: target, force: true });
  try {
    await git.checkout({ fs, dir: rootReal, ref: "main", noUpdateHead: true, dryRun: true });
  } catch {
    // Put main back; the working tree is untouched by a failed dry run.
    await git.writeRef({ fs, dir: rootReal, ref: MAIN_REF, value: expectedLocal, force: true });
    return false;
  }
  try {
    await git.checkout({ fs, dir: rootReal, ref: "main", noUpdateHead: true });
  } catch {
    // The real checkout may have changed files: do not hide that.
    await git.writeRef({ fs, dir: rootReal, ref: MAIN_REF, value: expectedLocal, force: true });
    throw new SyncFailure("local-history");
  }
  if (await readMain(rootReal) !== target) throw new SyncFailure("local-history");
  return true;
}
