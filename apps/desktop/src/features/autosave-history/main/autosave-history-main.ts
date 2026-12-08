/**
 * Main-process side of fine-grained local History (#64 layer 2).
 *
 * - After a save, the project is marked as changed. A checkpoint is taken at
 *   most once per interval (about 3 minutes) while saves keep coming, when
 *   another project starts saving, and once more at quit.
 * - Checkpoints go to `refs/maginalia/autosave` (local only, never pushed) and
 *   never move `main`, the index or the files. Nothing here deletes anything.
 * - Only Projects with an existing local History take part. Failures are
 *   silent for writing: a checkpoint never interrupts the editor.
 */
import {
  createAutosaveCheckpoint,
  exportAutosaveCheckpoint,
  listAutosaveCheckpoints,
  readIdentity,
  type LocalRepositoryOptions
} from "../../../repository-local-history";
import {
  AUTOSAVE_EXPORT_CHANNEL,
  AUTOSAVE_LIST_CHANNEL,
  AUTOSAVE_NOTE_SAVED_CHANNEL,
  AUTOSAVE_RECORD_NOW_CHANNEL,
  isAutosaveExportRequest,
  isAutosaveProjectRequest,
  type AutosaveActionResult,
  type AutosaveListResult
} from "../shared/ipc-contract";

interface InvokeEvent {
  readonly sender: object;
}

export interface AutosaveIpcMainLike {
  handle(channel: string, listener: (event: InvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface AutosaveTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface RegisterAutosaveHistoryOptions {
  readonly ipcMain: AutosaveIpcMainLike;
  readonly resolveProjectRoot: (owner: object, projectId: string) => Promise<{ kind: string; canonicalRoot?: string }>;
  readonly chooseEmptyFolder: (sender: object) => Promise<string | null>;
  readonly isTrustedSender: (sender: object) => boolean;
  readonly historyOptions?: (root: string) => Promise<LocalRepositoryOptions | undefined>;
  /** Default 3 minutes (#64: about 3 minutes; the loss on a crash is at most this). */
  readonly intervalMs?: number;
  readonly timers?: AutosaveTimers;
  readonly log?: (line: string) => void;
}

export interface AutosaveHistoryRegistration {
  /** Take a checkpoint for every project with unrecorded saves (before-quit). */
  flushAll(): Promise<void>;
  dispose(): void;
}

export const AUTOSAVE_INTERVAL_MS = 3 * 60 * 1000;

const CHANNELS = [AUTOSAVE_NOTE_SAVED_CHANNEL, AUTOSAVE_RECORD_NOW_CHANNEL, AUTOSAVE_LIST_CHANNEL, AUTOSAVE_EXPORT_CHANNEL] as const;

const realTimers: AutosaveTimers = {
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

interface RootState {
  dirty: boolean;
  timer: unknown;
  running: Promise<void> | null;
}

export function registerAutosaveHistoryMain(options: RegisterAutosaveHistoryOptions): AutosaveHistoryRegistration {
  const intervalMs = options.intervalMs ?? AUTOSAVE_INTERVAL_MS;
  const timers = options.timers ?? realTimers;
  const log = options.log ?? (() => undefined);
  const roots = new Map<string, RootState>();
  const listings = new WeakMap<object, { root: string; oids: readonly string[] }>();
  let lastRoot: string | null = null;
  let disposed = false;

  async function projectRoot(sender: object, projectId: string | null): Promise<string | null> {
    if (projectId === null) return null;
    try {
      const resolved = await options.resolveProjectRoot(sender, projectId);
      if (resolved.kind !== "resolved" || typeof resolved.canonicalRoot !== "string") return null;
      const identity = await readIdentity(resolved.canonicalRoot);
      return identity.kind === "project" ? resolved.canonicalRoot : null;
    } catch {
      return null;
    }
  }

  function state(root: string): RootState {
    let current = roots.get(root);
    if (!current) {
      current = { dirty: false, timer: null, running: null };
      roots.set(root, current);
    }
    return current;
  }

  /** One checkpoint at a time per root; never throws. */
  async function checkpoint(root: string): Promise<boolean> {
    const current = state(root);
    if (current.timer) {
      timers.clearTimeout(current.timer);
      current.timer = null;
    }
    while (current.running) await current.running;
    let created = false;
    const run = (async () => {
      current.dirty = false;
      try {
        created = (await createAutosaveCheckpoint(root, await options.historyOptions?.(root))).created;
      } catch (error) {
        // A held lock or a folder without History: try again after the next save.
        current.dirty = true;
        log(`autosave-history: skipped (${(error as { code?: string }).code ?? "error"})`);
      }
    })();
    current.running = run;
    await run;
    current.running = null;
    return created;
  }

  function noteSaved(root: string): void {
    if (disposed) return;
    if (lastRoot !== null && lastRoot !== root && state(lastRoot).dirty) void checkpoint(lastRoot);
    lastRoot = root;
    const current = state(root);
    current.dirty = true;
    if (!current.timer) {
      current.timer = timers.setTimeout(() => {
        current.timer = null;
        if (current.dirty) void checkpoint(root);
      }, intervalMs);
    }
  }

  function guarded<T>(fallback: T, handler: (event: InvokeEvent, ...args: unknown[]) => Promise<T>) {
    return async (event: InvokeEvent, ...args: unknown[]): Promise<T> => {
      if (!options.isTrustedSender(event.sender)) return fallback;
      try {
        return await handler(event, ...args);
      } catch {
        return fallback;
      }
    };
  }

  const failed: AutosaveActionResult = { ok: false, message: "細かい履歴を扱えませんでした。" };
  const { ipcMain } = options;

  ipcMain.handle(AUTOSAVE_NOTE_SAVED_CHANNEL, guarded<void>(undefined, async (event, request) => {
    if (!isAutosaveProjectRequest(request)) return;
    const root = await projectRoot(event.sender, request.projectId);
    if (root) noteSaved(root);
  }));

  ipcMain.handle(AUTOSAVE_RECORD_NOW_CHANNEL, guarded<AutosaveActionResult>(failed, async (event, request) => {
    if (!isAutosaveProjectRequest(request)) return failed;
    const root = await projectRoot(event.sender, request.projectId);
    if (!root) return { ok: false, message: "履歴のあるプロジェクトを開いてください。" };
    const created = await checkpoint(root);
    if (state(root).dirty) return { ok: false, message: "いまは記録できませんでした。少し待ってから、もう一度お試しください。" };
    return { ok: true, message: created ? "細かい履歴に記録しました。" : "前回の記録から変更はありません。" };
  }));

  ipcMain.handle(AUTOSAVE_LIST_CHANNEL, guarded<AutosaveListResult>({ kind: "error", message: failed.message }, async (event, request) => {
    if (!isAutosaveProjectRequest(request)) return { kind: "error", message: failed.message };
    const root = await projectRoot(event.sender, request.projectId);
    if (!root) return { kind: "error", message: "履歴のあるプロジェクトを開いてください。" };
    const entries = await listAutosaveCheckpoints(root, 500);
    listings.set(event.sender, { root, oids: entries.map((entry) => entry.oid) });
    return {
      kind: "listed",
      intervalMinutes: Math.round(intervalMs / 60000),
      entries: entries.map((entry, index) => ({ index, at: new Date(entry.timestamp * 1000).toISOString(), autosave: entry.autosave }))
    };
  }));

  ipcMain.handle(AUTOSAVE_EXPORT_CHANNEL, guarded<AutosaveActionResult>(failed, async (event, request) => {
    if (!isAutosaveExportRequest(request)) return failed;
    const root = await projectRoot(event.sender, request.projectId);
    const listing = listings.get(event.sender);
    const oid = listing && listing.root === root ? listing.oids[request.index] : undefined;
    if (!root || !oid) return { ok: false, message: "一覧を開き直してから、もう一度選んでください。" };
    const target = await options.chooseEmptyFolder(event.sender);
    if (!target) return { ok: false, message: "書き出しを中止しました。" };
    try {
      const result = await exportAutosaveCheckpoint(root, oid, target);
      return { ok: true, message: `その時点のファイル（${result.files} 件）を書き出しました。` };
    } catch (error) {
      return (error as { code?: string }).code === "target-exists"
        ? { ok: false, message: "空のフォルダを選んでください。選んだフォルダの中身はそのままです。" }
        : failed;
    }
  }));

  return {
    async flushAll() {
      await Promise.all([...roots.entries()].filter(([, current]) => current.dirty).map(([root]) => checkpoint(root)));
    },
    dispose() {
      disposed = true;
      for (const current of roots.values()) if (current.timer) timers.clearTimeout(current.timer);
      for (const channel of CHANNELS) ipcMain.removeHandler(channel);
    }
  };
}
