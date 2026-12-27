/**
 * Where earlier states of a document are kept (#64): ordinary gzip files in the app's own data folder on this PC.
 * Nothing is written into a Project, so no `.git`, no synced folder and no export ever sees them.
 *
 *   <root>/<hash of the document's path>/document.json          which document this is
 *   <root>/<hash of the document's path>/<time>-<reason>-<characters>-<hash>.md.gz
 *   <root>/<hash of the document's path>/undo.json.gz           its undo and redo steps (#74)
 *   <root>/<hash of the document's path>/tree.json.gz           its history tree (#74)
 *
 * The file name says everything the list needs, so there is no index that could break. All work runs one at a time.
 */
import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { writeFileAtomic } from "../../../atomic-file";
import type { DocumentHistoryEntry, DocumentHistoryReason } from "../shared/ipc-contract";
import { MAX_SNAPSHOT_LENGTH } from "../shared/undo-snapshot";
import { KEEP_UNDO_MS, statesOverLimit, statesToThin, TOTAL_LIMIT_BYTES } from "../shared/policy";

const pack = promisify(gzip);
const unpack = promisify(gunzip);
const ENTRY_ID = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-(auto|cut|outside|restore|branch)-(\d{1,8})-([0-9a-f]{16})$/u;
const DOCUMENT_DIRECTORY = /^[0-9a-f]{32}$/u;
const DOCUMENT_FILE = "document.json";
const UNDO_FILE = "undo.json.gz";
const TREE_FILE = "tree.json.gz";
const SUFFIX = ".md.gz";
const MAX_TEXT_BYTES = 16 * 1024 * 1024;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** The Project a document belongs to, so that its history is found again after the Project folder was moved. */
export interface DocumentHome {
  readonly projectId: string;
  readonly relativePath: string;
}

interface DocumentRecord {
  readonly schemaVersion: 1;
  readonly path: string;
  readonly home: DocumentHome | null;
}

interface StoredState extends DocumentHistoryEntry {
  readonly time: number;
  readonly hash: string;
}

export interface HistoryStoreOptions {
  readonly root: string;
  readonly findHome?: (documentPath: string) => Promise<DocumentHome | null>;
  readonly now?: () => number;
  readonly limitBytes?: number;
}

const digest = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");
const countCharacters = (text: string): number => Array.from(text.replace(/[\r\n]/gu, "")).length;

function parseEntryId(id: string): StoredState | null {
  const match = ENTRY_ID.exec(id);
  if (match === null) return null;
  const at = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${match[7]}Z`;
  const time = Date.parse(at);
  if (Number.isNaN(time)) return null;
  return { id, at, time, reason: match[8] as DocumentHistoryReason, characters: Number(match[9]), hash: match[10]! };
}

async function exists(target: string): Promise<boolean> {
  return lstat(target).then(() => true, () => false);
}

export class HistoryStore {
  private readonly now: () => number;
  private queue: Promise<unknown> = Promise.resolve();
  private sweptAt: number | null = null;

  public constructor(private readonly options: HistoryStoreOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Newest first. `documentPath` is the normalized real path of the document. */
  public list(documentPath: string): Promise<readonly DocumentHistoryEntry[]> {
    return this.serial(async () => {
      const directory = this.directoryOf(documentPath);
      if (!(await exists(directory))) await this.adoptMoved(documentPath, directory);
      return (await this.states(directory)).map(({ id, at, reason, characters }) => ({ id, at, reason, characters }));
    });
  }

  /** The text of one kept state; throws when it is missing or does not match what was kept. */
  public read(documentPath: string, entryId: string): Promise<string> {
    return this.serial(async () => {
      const state = parseEntryId(entryId);
      if (state === null) throw new Error("unknown history entry");
      const text = (await unpack(await readFile(path.join(this.directoryOf(documentPath), `${entryId}${SUFFIX}`)), { maxOutputLength: MAX_TEXT_BYTES })).toString("utf8");
      if (!digest(text).startsWith(state.hash)) throw new Error("the history entry is damaged");
      return text;
    });
  }

  /**
   * Keeps one state, under the time it was saved. The same text twice in a row is kept once,
   * and a branch only when its end is not kept yet.
   */
  public keep(documentPath: string, text: string, savedAt: number, reason: DocumentHistoryReason): Promise<void> {
    return this.serial(async () => {
      const directory = this.directoryOf(documentPath);
      await this.prepare(documentPath, directory);
      const hash = digest(text).slice(0, 16);
      const states = await this.states(directory);
      if (states[0]?.hash === hash || (reason === "branch" && states.some((state) => state.hash === hash))) return;
      const time = Math.min(savedAt, this.now());
      const id = `${new Date(time).toISOString().replace(/[-:.]/gu, "")}-${reason}-${countCharacters(text)}-${hash}`;
      await writeFileAtomic(path.join(directory, `${id}${SUFFIX}`), await pack(Buffer.from(text, "utf8")));
      if (this.sweptAt === null || Math.abs(this.now() - this.sweptAt) >= SWEEP_INTERVAL_MS) {
        this.sweptAt = this.now();
        // Behind the caller: a save never waits for tidying.
        void this.sweep().catch(() => undefined);
      }
    });
  }

  /** The undo steps last written, or null when there are none (or they cannot be read). */
  public readUndo(documentPath: string): Promise<string | null> {
    return this.readPacked(documentPath, UNDO_FILE);
  }

  public writeUndo(documentPath: string, snapshot: string): Promise<void> {
    return this.writePacked(documentPath, UNDO_FILE, snapshot);
  }

  /** The history tree last written, or null. */
  public readTree(documentPath: string): Promise<string | null> {
    return this.readPacked(documentPath, TREE_FILE);
  }

  public writeTree(documentPath: string, tree: string): Promise<void> {
    return this.writePacked(documentPath, TREE_FILE, tree);
  }

  private readPacked(documentPath: string, name: string): Promise<string | null> {
    return this.serial(async () => {
      const directory = this.directoryOf(documentPath);
      if (!(await exists(directory))) await this.adoptMoved(documentPath, directory);
      const packed = await readFile(path.join(directory, name)).catch(() => null);
      return packed === null ? null : (await unpack(packed, { maxOutputLength: MAX_SNAPSHOT_LENGTH * 4 })).toString("utf8");
    });
  }

  private writePacked(documentPath: string, name: string, text: string): Promise<void> {
    return this.serial(async () => {
      const directory = this.directoryOf(documentPath);
      await this.prepare(documentPath, directory);
      await writeFileAtomic(path.join(directory, name), await pack(Buffer.from(text, "utf8")));
    });
  }

  /** A file or folder was renamed or moved inside the app: its history goes with it. */
  public moved(fromPath: string, toPath: string): Promise<void> {
    return this.serial(async () => {
      const all = await this.records();
      const movedTargets = new Set<string>();
      for (const { directory, record } of all) {
        const inside = record.path.startsWith(`${fromPath}${path.sep}`);
        if (record.path !== fromPath && !inside) continue;
        const next = `${toPath}${record.path.slice(fromPath.length)}`;
        if (next === record.path) continue;
        movedTargets.add(this.directoryOf(next));
        await this.takeOver(directory, next, "move");
      }
      const clearStale = async (directory: string): Promise<void> => {
        if (movedTargets.has(directory)) return;
        for (const name of [UNDO_FILE, TREE_FILE]) await rm(path.join(directory, name), { force: true });
      };
      if (this.directoryOf(fromPath) !== this.directoryOf(toPath)) {
        await clearStale(this.directoryOf(toPath));
      }
      for (const { directory, record } of all) {
        if (!record.path.startsWith(`${toPath}${path.sep}`)) continue;
        const correspondingSource = `${fromPath}${record.path.slice(toPath.length)}`;
        if (this.directoryOf(correspondingSource) !== directory) await clearStale(directory);
      }
    });
  }

  /**
   * Thins every document's history and holds the total under the limit. Each document is one turn in the queue, so a
   * write asked for in the meantime (at quit, above all) waits for one document at most, not for the whole sweep.
   */
  public async sweep(): Promise<void> {
    const now = this.now();
    let undoBytes = 0;
    const trees: { at: number; bytes: number; file: string }[] = [];
    const kept: { at: number; bytes: number; document: string; file: string }[] = [];
    for (const name of await this.serial(() => this.documentDirectories())) {
      await this.serial(async () => {
        const directory = path.join(this.options.root, name);
        const undo = await lstat(path.join(directory, UNDO_FILE)).catch(() => null);
        if (undo !== null && now - undo.mtimeMs >= KEEP_UNDO_MS) await rm(path.join(directory, UNDO_FILE), { force: true });
        else undoBytes += undo?.size ?? 0;
        const tree = await lstat(path.join(directory, TREE_FILE)).catch(() => null);
        if (tree !== null) trees.push({ at: tree.mtimeMs, bytes: tree.size, file: path.join(directory, TREE_FILE) });
        const states = (await this.states(directory)).map((state) => ({ at: state.time, reason: state.reason, file: path.join(directory, `${state.id}${SUFFIX}`) }));
        const thinned = new Set(statesToThin(states, now));
        for (const state of thinned) await rm(state.file, { force: true });
        for (const state of states) {
          if (thinned.has(state)) continue;
          const bytes = await lstat(state.file).then((stats) => stats.size, () => 0);
          kept.push({ at: state.at, bytes, document: name, file: state.file });
        }
      });
    }
    await this.serial(async () => {
      const limit = this.options.limitBytes ?? TOTAL_LIMIT_BYTES;
      // Trees take at most half of the room; the ones written in longest ago go first.
      let treeBytes = trees.reduce((sum, tree) => sum + tree.bytes, 0);
      for (const tree of trees.sort((left, right) => left.at - right.at)) {
        if (treeBytes <= limit / 2) break;
        await rm(tree.file, { force: true });
        treeBytes -= tree.bytes;
      }
      for (const state of statesOverLimit(kept, Math.max(0, limit - undoBytes - treeBytes))) await rm(state.file, { force: true });
    });
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private directoryOf(documentPath: string): string {
    return path.join(this.options.root, digest(documentPath).slice(0, 32));
  }

  private async documentDirectories(): Promise<readonly string[]> {
    const entries = await readdir(this.options.root, { withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isDirectory() && DOCUMENT_DIRECTORY.test(entry.name)).map((entry) => entry.name);
  }

  private async states(directory: string): Promise<readonly StoredState[]> {
    const names = await readdir(directory).catch((error: unknown) => {
      if ((error as { code?: string }).code === "ENOENT") return [];
      throw error;
    });
    return names
      .flatMap((name) => (name.endsWith(SUFFIX) ? parseEntryId(name.slice(0, -SUFFIX.length)) ?? [] : []))
      .sort((left, right) => right.time - left.time || (left.id < right.id ? 1 : -1));
  }

  private async records(): Promise<readonly { readonly directory: string; readonly record: DocumentRecord }[]> {
    const found: { directory: string; record: DocumentRecord }[] = [];
    for (const name of await this.documentDirectories()) {
      const directory = path.join(this.options.root, name);
      try {
        const value = JSON.parse(await readFile(path.join(directory, DOCUMENT_FILE), "utf8")) as Partial<DocumentRecord> | null;
        if (value?.schemaVersion !== 1 || typeof value.path !== "string") continue;
        const home = typeof value.home?.projectId === "string" && typeof value.home.relativePath === "string" ? value.home : null;
        found.push({ directory, record: { schemaVersion: 1, path: value.path, home } });
      } catch { /* Unreadable: its states stay where they are and age like the others. */ }
    }
    return found;
  }

  private async prepare(documentPath: string, directory: string): Promise<void> {
    if (await exists(path.join(directory, DOCUMENT_FILE))) return;
    await this.adoptMoved(documentPath, directory);
    await this.writeRecord(directory, documentPath);
  }

  private async writeRecord(directory: string, documentPath: string): Promise<void> {
    await mkdir(directory, { recursive: true });
    const home = await this.options.findHome?.(documentPath).catch(() => null) ?? null;
    const record: DocumentRecord = { schemaVersion: 1, path: documentPath, home };
    await writeFileAtomic(path.join(directory, DOCUMENT_FILE), JSON.stringify(record));
  }

  /** Brings the states of `source` to the document now at `documentPath`, beside any it already has. */
  private async takeOver(source: string, documentPath: string, how: "move" | "copy"): Promise<void> {
    const target = this.directoryOf(documentPath);
    if (source === target) {
      await this.writeRecord(target, documentPath);
      return;
    }
    await this.writeRecord(target, documentPath);
    const names = (await this.states(source)).map((state) => `${state.id}${SUFFIX}`);
    for (const name of [UNDO_FILE, TREE_FILE]) {
      if (await exists(path.join(source, name))) names.push(name);
      else if (how === "move") await rm(path.join(target, name), { force: true });
    }
    for (const name of names) await (how === "move" ? rename : copyFile)(path.join(source, name), path.join(target, name));
    if (how === "move") await rm(path.join(source, DOCUMENT_FILE), { force: true });
  }

  /**
   * The Project folder was moved outside the app: same Project, same place inside it, and the old file is gone.
   * Copied, not moved: the old place may only be a drive that is not connected now.
   */
  private async adoptMoved(documentPath: string, directory: string): Promise<void> {
    if ((await this.states(directory)).length > 0) return;
    const home = await this.options.findHome?.(documentPath).catch(() => null) ?? null;
    if (home === null) return;
    for (const candidate of await this.records()) {
      const other = candidate.record;
      if (other.path === documentPath || other.home?.projectId !== home.projectId || other.home.relativePath !== home.relativePath) continue;
      // A copy of a Project keeps its own history: the original is still there.
      if (await exists(other.path)) continue;
      await this.takeOver(candidate.directory, documentPath, "copy");
    }
  }
}
