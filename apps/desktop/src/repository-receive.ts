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

import { randomUUID } from "node:crypto";
import { promises as fs, type Stats } from "node:fs";
import { dirname, join } from "node:path";

import { git } from "./lazy-modules.js";

import { validateRepositoryPath } from "./repository-filesystem.js";

const GIT_FS = { promises: fs };
const SHA1 = /^[0-9a-f]{40}$/;

export const RECEIVE_JOURNAL_NAME = "maginalia-receive.json";

interface Entry {
  readonly oid: string;
  readonly mode: string;
}

const journalPath = (root: string) => join(root, ".git", RECEIVE_JOURNAL_NAME);

/**
 * Write `bytes` to a unique temp file directly in `.git`, fsync, and atomically
 * rename into place. Never a sibling of the target: a temp file left in
 * `refs/heads` would read as an extra branch and stop History for good.
 */
export async function writeDurableFile(root: string, name: string, bytes: Uint8Array | string): Promise<void> {
  const targetPath = join(root, ".git", ...name.split("/"));
  const temporary = join(root, ".git", `maginalia-write-${process.pid}-${randomUUID()}.tmp`);
  try {
    const handle = await fs.open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, targetPath);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function hasPendingReceive(root: string): Promise<boolean> {
  return (await statOrNull(journalPath(root))) !== null;
}

export interface ReceiveOptions {
  /**
   * Workdesk only: a child Project the received version no longer holds at all
   * became independent (or left the Workdesk) elsewhere. Its files stay here.
   */
  readonly keepDepartedProjects?: boolean;
}

export async function beginReceive(root: string, from: string, to: string, options: ReceiveOptions = {}): Promise<void> {
  const journal = { version: 1, from, to, ...(options.keepDepartedProjects ? { keepDepartedProjects: true } : {}) };
  await writeDurableFile(root, RECEIVE_JOURNAL_NAME, `${JSON.stringify(journal)}\n`);
}

export async function endReceive(root: string): Promise<void> {
  await fs.rm(journalPath(root), { force: true });
}

export interface ReceiveRecoveryResult {
  readonly blocked: readonly string[];
  readonly recovered: boolean;
}

/**
 * Finish a receive that was interrupted. Returns the paths that stop it (the
 * journal is kept so it can be retried) and whether recovery actually applied
 * changes. When `main` and the index already match `to`, the receive had
 * finished before the crash and only the journal is cleared so post-receive
 * user edits are never overwritten or falsely blocked.
 */
export async function recoverPendingReceive(root: string): Promise<ReceiveRecoveryResult> {
  let text: string;
  try {
    text = await fs.readFile(journalPath(root), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { blocked: [], recovered: false };
    throw error;
  }
  const journal = JSON.parse(text) as { version?: unknown; from?: unknown; to?: unknown; keepDepartedProjects?: unknown };
  const { from, to } = journal;
  if (journal.version !== 1 || typeof from !== "string" || typeof to !== "string" || !SHA1.test(from) || !SHA1.test(to)) {
    throw new Error("unreadable receive journal");
  }
  const head = await git().resolveRef({ fs: GIT_FS, dir: root, ref: "refs/heads/main" });
  if (head !== from && head !== to) {
    await endReceive(root);
    return { blocked: [], recovered: false };
  }
  if (head === to && await indexMatchesCommit(root, to)) {
    await endReceive(root);
    return { blocked: [], recovered: false };
  }
  const blocked = await applyReceive(root, from, to, { keepDepartedProjects: journal.keepDepartedProjects === true });
  if (blocked.length === 0) await endReceive(root);
  return { blocked, recovered: blocked.length === 0 };
}

/** Apply `from` → `to`. Writes nothing and returns the paths when blocked. */
export async function applyReceive(root: string, from: string, to: string, options: ReceiveOptions = {}): Promise<readonly string[]> {
  const before = await filesOf(root, from);
  const after = await filesOf(root, to);
  const departed = options.keepDepartedProjects ? departedProjects(before, after) : new Set<string>();
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path)?.oid !== after.get(path)?.oid || before.get(path)?.mode !== after.get(path)?.mode);
  const removedPaths = changed.filter((candidate) => !after.has(candidate));
  const removedByLower = new Map(removedPaths.map((candidate) => [candidate.toLowerCase(), candidate]));

  const blocked: string[] = [];
  for (const path of changed) {
    validateRepositoryPath(path);
    if (departed.has(projectDirectoryOf(path) ?? "")) continue;
    const parentBlocker = await checkParents(root, path, before, after);
    if (parentBlocker !== null) {
      blocked.push(parentBlocker);
      continue;
    }
    const absolute = join(root, ...path.split("/"));
    const stat = await statOrNull(absolute);
    if (!stat) continue;
    if (stat.isDirectory()) {
      const hasRemovableChild = [...before.keys()].some((other) => other.startsWith(`${path}/`) && !after.has(other));
      if (!after.has(path) || !hasRemovableChild) {
        blocked.push(path);
        continue;
      }
      await collectDirectoryBlockers(root, path, before, after, blocked);
      continue;
    }
    if (!stat.isFile()) {
      blocked.push(path);
      continue;
    }
    const { oid } = await git().hashBlob({ object: await fs.readFile(absolute) });
    if (oid === before.get(path)?.oid || oid === after.get(path)?.oid) continue;
    const caseAliasBefore = !before.has(path) ? removedByLower.get(path.toLowerCase()) : undefined;
    if (caseAliasBefore !== undefined && await isCaseAliasFile(root, caseAliasBefore, stat)) {
      if (oid === before.get(caseAliasBefore)?.oid) continue;
    }
    blocked.push(path);
  }
  if (blocked.length > 0) return [...new Set(blocked)].sort();

  // Removals first, so a rename that only changes case, or a file that became
  // a folder, does not collide with what replaces it.
  for (const path of removedPaths) {
    if (departed.has(projectDirectoryOf(path) ?? "")) {
      await git().updateIndex({ fs: GIT_FS, dir: root, filepath: path, remove: true, force: true });
      continue;
    }
    const target = join(root, ...path.split("/"));
    if ((await statOrNull(target))?.isFile()) await fs.unlink(target);
    for (let parent = dirname(target); parent.length > root.length; parent = dirname(parent)) {
      try {
        await fs.rmdir(parent);
      } catch {
        break;
      }
    }
    await git().updateIndex({ fs: GIT_FS, dir: root, filepath: path, remove: true, force: true });
  }
  for (const path of changed.filter((candidate) => after.has(candidate))) {
    const entry = after.get(path)!;
    const target = join(root, ...path.split("/"));
    const { blob } = await git().readBlob({ fs: GIT_FS, dir: root, oid: entry.oid });
    await fs.mkdir(dirname(target), { recursive: true });
    if ((await statOrNull(target))?.isDirectory()) {
      await fs.rmdir(target);
    }
    const temporary = join(root, ".git", `maginalia-receive-${process.pid}-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, blob);
      if (entry.mode === "100755") await fs.chmod(temporary, 0o755);
      await fs.rename(temporary, target);
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
    }
    await git().updateIndex({ fs: GIT_FS, dir: root, filepath: path, add: true, oid: entry.oid, mode: Number.parseInt(entry.mode, 8) });
  }
  await writeDurableFile(root, "refs/heads/main", `${to}\n`);
  return [];
}

function projectDirectoryOf(path: string): string | null {
  return /^projects\/[^/]+(?=\/)/u.exec(path)?.[0] ?? null;
}

/** Project directories gone as a whole. One whose identity marker moved was only renamed. */
function departedProjects(before: ReadonlyMap<string, Entry>, after: ReadonlyMap<string, Entry>): Set<string> {
  const markers = (files: ReadonlyMap<string, Entry>) => [...files]
    .filter(([path]) => /^projects\/[^/]+\/[^/]+\.magi$/iu.test(path));
  const kept = new Set([...after.keys()].map(projectDirectoryOf));
  const known = new Set(markers(after).map(([, entry]) => entry.oid));
  const renamed = new Set(markers(before).filter(([, entry]) => known.has(entry.oid)).map(([path]) => projectDirectoryOf(path)));
  const departed = new Set<string>();
  for (const path of before.keys()) {
    const directory = projectDirectoryOf(path);
    if (directory !== null && !kept.has(directory) && !renamed.has(directory)) departed.add(directory);
  }
  return departed;
}

async function indexMatchesCommit(root: string, commit: string): Promise<boolean> {
  let matches = true;
  try {
    await git().walk({
      fs: GIT_FS,
      dir: root,
      trees: [git().STAGE(), git().TREE({ ref: commit })],
      map: async (filepath, [stage, tree]) => {
        if (filepath === ".") return undefined;
        if (!matches) return null;
        const stageType = stage ? await stage.type() : null;
        const treeType = tree ? await tree.type() : null;
        if (stageType === "tree" || treeType === "tree") {
          if (stageType === "tree" && treeType === "tree") return undefined;
          matches = false;
          return null;
        }
        if (!stage || !tree) {
          matches = false;
          return null;
        }
        if ((await stage.oid()) !== (await tree.oid()) || (await stage.mode()) !== (await tree.mode())) {
          matches = false;
          return null;
        }
        return null;
      },
    });
    return matches;
  } catch {
    return false;
  }
}

async function checkParents(
  root: string,
  path: string,
  before: ReadonlyMap<string, Entry>,
  after: ReadonlyMap<string, Entry>,
): Promise<string | null> {
  const segments = path.split("/");
  for (let depth = 1; depth < segments.length; depth += 1) {
    const prefix = segments.slice(0, depth).join("/");
    const pStat = await statOrNull(join(root, ...segments.slice(0, depth)));
    if (!pStat) return null;
    if (pStat.isSymbolicLink()) return path;
    if (pStat.isFile()) {
      const replacedTrackedFile = after.has(path) && before.has(prefix) && !after.has(prefix);
      if (!replacedTrackedFile) return prefix;
      continue;
    }
    if (!pStat.isDirectory()) return prefix;
  }
  return null;
}

async function collectDirectoryBlockers(
  root: string,
  dirRel: string,
  before: ReadonlyMap<string, Entry>,
  after: ReadonlyMap<string, Entry>,
  blocked: string[],
): Promise<boolean> {
  const dirAbs = join(root, ...dirRel.split("/"));
  const entries = await fs.readdir(dirAbs, { withFileTypes: true });
  const prefix = `${dirRel}/`;
  const expectsRemovedChild = [...before.keys()].some((other) => other.startsWith(prefix) && !after.has(other));
  if (entries.length === 0) return expectsRemovedChild;

  let hasRemovable = false;
  for (const entry of entries) {
    const childRel = `${dirRel}/${entry.name}`;
    const childAbs = join(root, ...childRel.split("/"));
    const childStat = await statOrNull(childAbs);
    if (!childStat) continue;
    if (childStat.isSymbolicLink()) {
      blocked.push(childRel);
      continue;
    }
    if (childStat.isDirectory()) {
      const removable = await collectDirectoryBlockers(root, childRel, before, after, blocked);
      if (!removable) blocked.push(childRel);
      else hasRemovable = true;
      continue;
    }
    if (!childStat.isFile()) {
      blocked.push(childRel);
      continue;
    }
    if (!before.has(childRel) || after.has(childRel)) {
      blocked.push(childRel);
      continue;
    }
    const { oid } = await git().hashBlob({ object: await fs.readFile(childAbs) });
    if (oid !== before.get(childRel)?.oid) {
      blocked.push(childRel);
      continue;
    }
    hasRemovable = true;
  }
  return hasRemovable;
}

async function isCaseAliasFile(root: string, oldPath: string, targetStat: Stats): Promise<boolean> {
  const oldStat = await statOrNull(join(root, ...oldPath.split("/")));
  if (!oldStat || !oldStat.isFile()) return false;
  if (targetStat.ino !== 0 && oldStat.ino !== 0) {
    return oldStat.dev === targetStat.dev && oldStat.ino === targetStat.ino;
  }
  return process.platform === "win32";
}

async function filesOf(root: string, commit: string): Promise<Map<string, Entry>> {
  const files = new Map<string, Entry>();
  async function visit(treeOid: string, prefix: string): Promise<void> {
    const { tree } = await git().readTree({ fs: GIT_FS, dir: root, oid: treeOid });
    for (const entry of tree) {
      const path = prefix ? `${prefix}/${entry.path}` : entry.path;
      if (entry.type === "tree") await visit(entry.oid, path);
      else if (entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755")) files.set(path, { oid: entry.oid, mode: entry.mode });
      else throw new Error("unsupported entry in received tree");
    }
  }
  await visit((await git().readCommit({ fs: GIT_FS, dir: root, oid: commit })).commit.tree, "");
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
