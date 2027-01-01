/**
 * Main-process side of the Library Index (0.2.15, #45).
 *
 * - The index file is a cache in userData (`library-index/index.v1.json`), written atomically. It is never the
 *   authority: missing → built; corrupt → renamed to `.corrupt-<stamp>` (nothing is deleted) and rebuilt; a file from
 *   a newer build is left alone and the index is kept in memory only.
 * - Built from portable files only (`builder.ts`); no network. A Shelf or Project that cannot be read is reported and
 *   the rest stays searchable.
 * - The open Project is always part of the index: when it is missing from the cached sources the index is rebuilt.
 * - Every channel checks the sender (fail-closed).
 */
import { createHash } from "node:crypto";
import { readFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "../../../atomic-file";
import { buildLibraryIndex, projectFingerprint, shelfFingerprint, type IndexProject, type ShelfEntitiesLike } from "./builder";
import {
  LIBRARY_INDEX_REBUILD_CHANNEL,
  LIBRARY_INDEX_SEARCH_CHANNEL,
  type LibraryIndexRebuildResult,
  type LibraryIndexSearchResult,
  type LibraryIndexSummary
} from "../shared/ipc-contract";
import { KIND_SEQUENCE, MAX_INDEX_FILE_BYTES, MAX_QUERY_CHARS, parseLibraryIndex, searchIndex, serializeLibraryIndex, type IndexEntryKind, type LibraryIndexFile } from "../shared/model";

export interface LibraryIndexInvokeEvent { readonly sender: object }
export interface LibraryIndexIpcMainLike {
  handle(channel: string, listener: (event: LibraryIndexInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface RegisteredProjectLike {
  readonly projectIdentityId: string;
  readonly title: string;
  /** null when the Project is not available on this PC. */
  readonly root: string | null;
}

export interface RegisterLibraryIndexMainOptions {
  readonly ipcMain: LibraryIndexIpcMainLike;
  readonly indexDirectory: string;
  readonly readShelf: (owner: object) => Promise<ShelfEntitiesLike | { readonly unavailable: string }>;
  /** Workdesk-registered Projects (an empty list without a Workdesk). */
  readonly registeredProjects: () => Promise<readonly RegisteredProjectLike[]>;
  readonly resolveOpenProject: (owner: object, projectId: string) => Promise<{ readonly root: string; readonly title: string } | null>;
  readonly isTrustedSender?: (sender: object) => boolean;
  readonly now?: () => Date;
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
}

function samePath(left: string, right: string): boolean {
  const a = path.resolve(left); const b = path.resolve(right);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function openKeyFor(root: string): string {
  return `open:${createHash("sha256").update(process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root)).digest("hex").slice(0, 16)}`;
}

/** How often a search may look for changed files (names, sizes, times only). */
export const CHECK_INTERVAL_MS = 2_000;

const REFUSED = { kind: "error", message: "索引の要求が正しくありません。" } as const;

export function createLibraryIndexHandlers(options: Omit<RegisterLibraryIndexMainOptions, "ipcMain">) {
  const now = options.now ?? (() => new Date());
  const filePath = path.join(options.indexDirectory, "index.v1.json");
  let memory: LibraryIndexFile | null = null;
  let keepInMemoryOnly = false;
  let building: Promise<LibraryIndexFile> | null = null;
  let loading: Promise<{ file: LibraryIndexFile | null; corrupt: boolean }> | null = null;
  let checkedAt = Number.NEGATIVE_INFINITY;

  const trusted = (event: LibraryIndexInvokeEvent): boolean => {
    try { return options.isTrustedSender?.(event.sender) === true; } catch { return false; }
  };

  async function projectList(owner: object, projectId: string | null): Promise<{ list: (IndexProject | { key: string; title: string; unavailable: string })[]; openKey?: string }> {
    const list: (IndexProject | { key: string; title: string; unavailable: string })[] = [];
    let registered: readonly RegisteredProjectLike[] = [];
    try { registered = await options.registeredProjects(); } catch { registered = []; }
    for (const project of registered) {
      const key = `project:${project.projectIdentityId.toLowerCase()}`;
      list.push(project.root === null ? { key, title: project.title, unavailable: "この PC では見つかりません。" } : { key, title: project.title, root: project.root });
    }
    let openKey: string | undefined;
    if (projectId !== null) {
      const open = await options.resolveOpenProject(owner, projectId).catch(() => null);
      if (open !== null) {
        const same = list.find((item): item is IndexProject => "root" in item && samePath(item.root, open.root));
        if (same !== undefined) openKey = same.key;
        else {
          openKey = openKeyFor(open.root);
          list.push({ key: openKey, title: open.title, root: open.root });
        }
      }
    }
    return openKey === undefined ? { list } : { list, openKey };
  }

  async function quarantine(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const target = `${filePath}.corrupt-${stamp(now())}${attempt === 0 ? "" : `-${attempt}`}`;
      if (await stat(target).then(() => true, () => false)) continue;
      await rename(filePath, target);
      return;
    }
    throw new Error("no free name to set the index aside");
  }

  /** A file that could not be set aside is never written over. */
  async function setAside(): Promise<{ file: null; corrupt: true }> {
    await quarantine().catch(() => { keepInMemoryOnly = true; });
    return { file: null, corrupt: true };
  }

  /** Shared by concurrent calls: a second reader would find the file already set aside and stop saving the index. */
  function loadCache(): Promise<{ file: LibraryIndexFile | null; corrupt: boolean }> {
    loading ??= readCache().finally(() => { loading = null; });
    return loading;
  }

  async function readCache(): Promise<{ file: LibraryIndexFile | null; corrupt: boolean }> {
    try {
      const info = await stat(filePath);
      if (!info.isFile() || info.size > MAX_INDEX_FILE_BYTES) return await setAside();
      const parsed = parseLibraryIndex(await readFile(filePath, "utf8"));
      if (parsed.kind === "ok") return { file: parsed.value, corrupt: false };
      if (parsed.kind === "unsupported-version") { keepInMemoryOnly = true; return { file: null, corrupt: false }; }
      return await setAside();
    } catch (error) {
      // Missing is the ordinary first run. Anything else (a lock, a permission) is a file that cannot be read.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { file: null, corrupt: false };
      return await setAside();
    }
  }

  async function build(owner: object, projectId: string | null): Promise<LibraryIndexFile> {
    building ??= (async () => {
      const { list } = await projectList(owner, projectId);
      const file = await buildLibraryIndex({ readShelf: () => options.readShelf(owner), projects: async () => list, now });
      memory = file;
      if (!keepInMemoryOnly) await writeFileAtomic(filePath, serializeLibraryIndex(file)).catch(() => undefined);
      return file;
    })().finally(() => { building = null; });
    return building;
  }

  /**
   * True when the Shelf or a Project no longer looks the way the index saw it (a file added, removed, edited or
   * saved elsewhere). Checked at most every CHECK_INTERVAL_MS and only by names, sizes and times (0.2.15 h4).
   */
  async function changedSince(owner: object, projectId: string | null, file: LibraryIndexFile): Promise<boolean> {
    const at = now().getTime();
    if (at - checkedAt < CHECK_INTERVAL_MS) return false;
    checkedAt = at;
    try {
      const seen = new Map(file.sources.map((source) => [source.key, source.status === "ok" ? source.fingerprint ?? "" : "unavailable"]));
      const shelf = await options.readShelf(owner).catch(() => ({ unavailable: "" }));
      const shelfNow = "unavailable" in shelf ? "unavailable" : shelfFingerprint(shelf);
      if ((seen.get("shelf") ?? "unavailable") !== shelfNow) return true;
      const { list } = await projectList(owner, projectId);
      const keys = new Set(["shelf"]);
      for (const project of list) {
        keys.add(project.key);
        const was = seen.get(project.key);
        if (was === undefined) return true;
        const isNow = "root" in project ? await projectFingerprint(project).catch(() => "unavailable") : "unavailable";
        if (was !== isNow) return true;
      }
      return [...seen.keys()].some((key) => !keys.has(key) && key !== "project:*");
    } catch {
      return false;
    }
  }

  async function obtain(owner: object, projectId: string | null, force: boolean): Promise<{ file: LibraryIndexFile; origin: LibraryIndexSummary["origin"]; openKey?: string }> {
    const { openKey } = await projectList(owner, projectId);
    if (force) {
      // The cache is looked at before it is first written: a newer or unreadable file is never written over.
      if (memory === null) await loadCache();
      return { file: await build(owner, projectId), origin: "built", ...(openKey === undefined ? {} : { openKey }) };
    }
    let origin: LibraryIndexSummary["origin"] = "memory";
    if (memory === null) {
      const cached = await loadCache();
      if (cached.file !== null) { memory = cached.file; origin = "cache"; }
      else origin = cached.corrupt ? "rebuilt-after-corruption" : "built";
    }
    const current = memory;
    const missingOpen = current !== null && openKey !== undefined && !current.sources.some((source) => source.key === openKey);
    if (current === null || missingOpen) {
      const file = await build(owner, projectId);
      checkedAt = now().getTime();
      return { file, origin: origin === "rebuilt-after-corruption" ? origin : "built", ...(openKey === undefined ? {} : { openKey }) };
    }
    if (await changedSince(owner, projectId, current)) {
      return { file: await build(owner, projectId), origin: "refreshed", ...(openKey === undefined ? {} : { openKey }) };
    }
    return { file: current, origin, ...(openKey === undefined ? {} : { openKey }) };
  }

  function summary(file: LibraryIndexFile, origin: LibraryIndexSummary["origin"], openKey?: string): LibraryIndexSummary {
    return { builtAt: file.builtAt, sources: file.sources, entries: file.entries.length, origin, ...(openKey === undefined ? {} : { openProjectKey: openKey }) };
  }

  function requestOf(request: unknown): { query: string; projectId: string | null; kinds?: IndexEntryKind[] } | null {
    if (typeof request !== "object" || request === null) return null;
    const value = request as { query?: unknown; projectId?: unknown; kinds?: unknown };
    let kinds: IndexEntryKind[] | undefined;
    if (value.kinds !== undefined) {
      if (!Array.isArray(value.kinds) || value.kinds.length > KIND_SEQUENCE.length || !value.kinds.every((kind) => typeof kind === "string" && (KIND_SEQUENCE as readonly string[]).includes(kind))) return null;
      kinds = value.kinds as IndexEntryKind[];
    }
    if (value.query !== undefined && (typeof value.query !== "string" || value.query.length > MAX_QUERY_CHARS)) return null;
    if (value.projectId !== undefined && (typeof value.projectId !== "string" || value.projectId.length === 0 || value.projectId.length > 512)) return null;
    return { query: typeof value.query === "string" ? value.query : "", projectId: typeof value.projectId === "string" ? value.projectId : null, ...(kinds === undefined ? {} : { kinds }) };
  }

  return {
    async search(event: LibraryIndexInvokeEvent, request: unknown): Promise<LibraryIndexSearchResult> {
      if (!trusted(event)) return REFUSED;
      const parsed = requestOf(request);
      if (parsed === null) return REFUSED;
      try {
        const { file, origin, openKey } = await obtain(event.sender, parsed.projectId, false);
        const outcome = searchIndex(file.entries, parsed.query, undefined, parsed.kinds);
        return { kind: "ok", summary: summary(file, origin, openKey), results: outcome.results, total: outcome.total, counts: outcome.counts };
      } catch {
        return { kind: "error", message: "索引を用意できませんでした。" };
      }
    },
    async rebuild(event: LibraryIndexInvokeEvent, request: unknown): Promise<LibraryIndexRebuildResult> {
      if (!trusted(event)) return REFUSED;
      const parsed = requestOf(request ?? {});
      if (parsed === null) return REFUSED;
      try {
        const { file, openKey } = await obtain(event.sender, parsed.projectId, true);
        return { kind: "ok", summary: summary(file, "built", openKey) };
      } catch {
        return { kind: "error", message: "索引を作り直せませんでした。" };
      }
    }
  };
}

/** The single call `main.ts` makes. */
export function registerLibraryIndexMain(options: RegisterLibraryIndexMainOptions): void {
  const handlers = createLibraryIndexHandlers(options);
  options.ipcMain.removeHandler(LIBRARY_INDEX_SEARCH_CHANNEL);
  options.ipcMain.removeHandler(LIBRARY_INDEX_REBUILD_CHANNEL);
  options.ipcMain.handle(LIBRARY_INDEX_SEARCH_CHANNEL, (event, request) => handlers.search(event, request));
  options.ipcMain.handle(LIBRARY_INDEX_REBUILD_CHANNEL, (event, request) => handlers.rebuild(event, request));
}
