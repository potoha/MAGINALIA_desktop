/**
 * Moving `main` and the working files forward to a version received from the
 * backup, in a way that survives a crash, a full disk or a file held open.
 *
 * A journal in `.git` records "from → to" before anything changes. Applying is
 * repeatable: every changed path must still hold the old or the new content
 * (or be missing), so an interrupted run is simply applied again. A file that
 * holds anything else is the user's own work: nothing is written at all and
 * the path is reported.
 *
 * Callers hold the History operation lock around every function here.
 */

import { promises as fs, type Stats } from "node:fs";
import { dirname, join } from "node:path";

import * as git from "isomorphic-git";

import { validateRepositoryPath } from "./repository-filesystem.js";

const GIT_FS = { promises: fs };
const SHA1 = /^[0-9a-f]{40}$/;

export const RECEIVE_JOURNAL_NAME = "maginalia-receive.json";

interface Entry {
  readonly oid: string;
  readonly mode: string;
}

const journalPath = (root: string) => join(root, ".git", RECEIVE_JOURNAL_NAME);

export async function beginReceive(root: string, from: string, to: string): Promise<void> {
  const temporary = `${journalPath(root)}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify({ version: 1, from, to })}\n`, "utf8");
  await fs.rename(temporary, journalPath(root));
}

export async function endReceive(root: string): Promise<void> {
  await fs.rm(journalPath(root), { force: true });
}

/**
 * Finish a receive that was interrupted. Returns the paths that stop it (the
 * journal is kept so it can be retried), or an empty list.
 */
export async function recoverPendingReceive(root: string): Promise<readonly string[]> {
  let text: string;
  try {
    text = await fs.readFile(journalPath(root), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const journal = JSON.parse(text) as { version?: unknown; from?: unknown; to?: unknown };
  const { from, to } = journal;
  if (journal.version !== 1 || typeof from !== "string" || typeof to !== "string" || !SHA1.test(from) || !SHA1.test(to)) {
    throw new Error("unreadable receive journal");
  }
  const head = await git.resolveRef({ fs: GIT_FS, dir: root, ref: "refs/heads/main" });
  if (head !== from && head !== to) {
    await endReceive(root);
    return [];
  }
  const blocked = await applyReceive(root, from, to);
  if (blocked.length === 0) await endReceive(root);
  return blocked;
}

/** Apply `from` → `to`. Writes nothing and returns the paths when blocked. */
export async function applyReceive(root: string, from: string, to: string): Promise<readonly string[]> {
  const before = await filesOf(root, from);
  const after = await filesOf(root, to);
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path)?.oid !== after.get(path)?.oid || before.get(path)?.mode !== after.get(path)?.mode);

  const blocked: string[] = [];
  for (const path of changed) {
    validateRepositoryPath(path);
    if (await hasLinkedParent(root, path)) {
      blocked.push(path);
      continue;
    }
    const stat = await statOrNull(join(root, ...path.split("/")));
    if (!stat) continue;
    if (stat.isDirectory()) {
      const prefix = `${path}/`;
      if (![...before.keys(), ...after.keys()].some((other) => other.startsWith(prefix))) blocked.push(path);
      continue;
    }
    if (!stat.isFile()) {
      blocked.push(path);
      continue;
    }
    const { oid } = await git.hashBlob({ object: await fs.readFile(join(root, ...path.split("/"))) });
    if (oid !== before.get(path)?.oid && oid !== after.get(path)?.oid) blocked.push(path);
  }
  if (blocked.length > 0) return blocked.sort();

  // Removals first, so a rename that only changes case, or a file that became
  // a folder, does not collide with what replaces it.
  for (const path of changed.filter((candidate) => !after.has(candidate))) {
    const target = join(root, ...path.split("/"));
    if ((await statOrNull(target))?.isFile()) await fs.unlink(target);
    for (let parent = dirname(target); parent.length > root.length; parent = dirname(parent)) {
      try {
        await fs.rmdir(parent);
      } catch {
        break;
      }
    }
    await git.updateIndex({ fs: GIT_FS, dir: root, filepath: path, remove: true, force: true });
  }
  const temporary = join(root, ".git", "maginalia-receive.file");
  for (const path of changed.filter((candidate) => after.has(candidate))) {
    const entry = after.get(path)!;
    const target = join(root, ...path.split("/"));
    const { blob } = await git.readBlob({ fs: GIT_FS, dir: root, oid: entry.oid });
    await fs.mkdir(dirname(target), { recursive: true });
    await fs.writeFile(temporary, blob);
    if (entry.mode === "100755") await fs.chmod(temporary, 0o755);
    await fs.rename(temporary, target);
    await git.updateIndex({ fs: GIT_FS, dir: root, filepath: path, add: true, oid: entry.oid, mode: Number.parseInt(entry.mode, 8) });
  }
  await git.writeRef({ fs: GIT_FS, dir: root, ref: "refs/heads/main", value: to, force: true });
  return [];
}

async function filesOf(root: string, commit: string): Promise<Map<string, Entry>> {
  const files = new Map<string, Entry>();
  async function visit(treeOid: string, prefix: string): Promise<void> {
    const { tree } = await git.readTree({ fs: GIT_FS, dir: root, oid: treeOid });
    for (const entry of tree) {
      const path = prefix ? `${prefix}/${entry.path}` : entry.path;
      if (entry.type === "tree") await visit(entry.oid, path);
      else if (entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755")) files.set(path, { oid: entry.oid, mode: entry.mode });
      else throw new Error("unsupported entry in received tree");
    }
  }
  await visit((await git.readCommit({ fs: GIT_FS, dir: root, oid: commit })).commit.tree, "");
  return files;
}

async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await fs.lstat(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

async function hasLinkedParent(root: string, path: string): Promise<boolean> {
  const segments = path.split("/");
  for (let depth = 1; depth < segments.length; depth += 1) {
    if ((await statOrNull(join(root, ...segments.slice(0, depth))))?.isSymbolicLink()) return true;
  }
  return false;
}
