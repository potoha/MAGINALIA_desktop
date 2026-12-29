/**
 * Local repository reads and the one local write Sync performs
 * (fast-forward of `main`). #65 S6/S7: SYNC-20, SYNC-26, SYNC-27, SYNC-28.
 *
 * Callers hold the History operation lock (`withLocalHistoryOperation`)
 * around every function here, so none of them races a checkpoint.
 */

import { promises as nodeFs } from "node:fs";
import { join } from "node:path";

import { git } from "../lazy-modules.js";

import { MAIN_REF, SYNC_TRACKING_REF } from "../repository-local-history.js";
import { applyReceive, beginReceive, endReceive, writeDurableFile, type ReceiveOptions } from "../repository-receive.js";
import type { FetchedRelation } from "./sync-decision.js";
import { SyncFailure } from "./sync-redaction.js";

const fs = { promises: nodeFs };
const SHA1 = /^[0-9a-f]{40}$/;

export async function readMain(rootReal: string): Promise<string> {
  const head = await git().resolveRef({ fs, dir: rootReal, ref: MAIN_REF }).catch(() => null);
  if (!head || !SHA1.test(head)) throw new SyncFailure("local-history");
  return head;
}

export async function readTracking(rootReal: string): Promise<string | null> {
  const head = await git().resolveRef({ fs, dir: rootReal, ref: SYNC_TRACKING_REF }).catch(() => null);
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
    git().isDescendent({ fs, dir: rootReal, oid, ancestor, depth: -1 }).catch(() => false);
  if (await isDescendant(localHead, remoteHead)) return "ahead";
  if (await isDescendant(remoteHead, localHead)) return "behind";
  return "diverged";
}

/**
 * Tracked files whose working copy differs from `main` (modified or deleted).
 * Untracked files are reported separately; neither is changed.
 */
export async function workingTreeChanges(rootReal: string): Promise<{ modified: number; untracked: number }> {
  const matrix = await git().statusMatrix({ fs, dir: rootReal, ref: MAIN_REF });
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
export async function fastForwardMain(rootReal: string, expectedLocal: string, target: string, options: ReceiveOptions = {}): Promise<boolean> {
  if (!SHA1.test(expectedLocal) || !SHA1.test(target)) throw new SyncFailure("local-history");
  if (await readMain(rootReal) !== expectedLocal) throw new SyncFailure("local-history");
  const isFastForward = await git().isDescendent({ fs, dir: rootReal, oid: target, ancestor: expectedLocal, depth: -1 });
  if (!isFastForward) throw new SyncFailure("local-history");

  const changes = await workingTreeChanges(rootReal);
  if (changes.modified > 0) return false;
  // Any path the fast-forward would newly create must not exist on disk yet
  // (covers ignored files). A rename that only changes case, or a tracked
  // directory whose removed children give way to a file, is verified in applyReceive.
  const current = new Set(await git().listFiles({ fs, dir: rootReal, ref: expectedLocal }));
  const incoming = new Set(await git().listFiles({ fs, dir: rootReal, ref: target }));
  const removed = [...current].filter((path) => !incoming.has(path));
  const removedKeys = new Set(removed.map((path) => path.toLowerCase()));
  for (const path of incoming) {
    if (current.has(path) || removedKeys.has(path.toLowerCase())) continue;
    try {
      const stat = await nodeFs.lstat(join(rootReal, ...path.split("/")));
      if (stat.isDirectory() && removed.some((gone) => gone.startsWith(`${path}/`))) continue;
      return false;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // ENOTDIR: a parent is a file. Fine only if this receive removes it.
      if (code === "ENOTDIR" && removed.some((gone) => path.startsWith(`${gone}/`))) continue;
      if (code !== "ENOENT") return false;
    }
  }

  // Journalled: a crash or a locked file part-way leaves the journal, and the
  // next History operation finishes the job.
  await beginReceive(rootReal, expectedLocal, target, options);
  let blocked: readonly string[];
  try {
    blocked = await applyReceive(rootReal, expectedLocal, target, options);
  } catch {
    throw new SyncFailure("local-history");
  }
  await endReceive(rootReal);
  if (blocked.length > 0) return false;
  if (await readMain(rootReal) !== target) throw new SyncFailure("local-history");
  return true;
}

/** The hosting service's `main` as last fetched, or null. */
export async function readFetchedMain(root: string): Promise<string | null> {
  return git().resolveRef({ fs, dir: root, ref: "refs/remotes/origin/main" }).catch(() => null);
}

/** Does this version of a Workdesk hold its child Projects? */
export async function holdsProjects(rootReal: string, commit: string): Promise<boolean> {
  return git().readTree({ fs, dir: rootReal, oid: commit, filepath: "projects" }).then(() => true, () => false);
}

/**
 * One commit holding `head`'s tree on top of `base`. The index keeps matching
 * because the tree is the same. Only History that was never sent is folded.
 */
export async function writeSquashed(rootReal: string, head: string, base: string): Promise<string> {
  const { commit } = await git().readCommit({ fs, dir: rootReal, oid: head });
  return git().writeCommit({ fs, dir: rootReal, commit: { ...commit, parent: [base], gpgsig: undefined } });
}

export async function publishSquashed(rootReal: string, oid: string): Promise<void> {
  if (!SHA1.test(oid)) throw new SyncFailure("local-history");
  await writeDurableFile(rootReal, "refs/heads/main", `${oid}\n`);
}
