/**
 * When Sync runs. Nothing is sent automatically unless the person chose it
 * for the folder (`send` in the registry; the default is "manual").
 *
 *   explicit      `maginalia.sync.now`                         immediately
 *   periodic      every 10/30/60 min, if something was saved since the last send
 *   project-open  when a folder opens (automatic settings, or a Workdesk that holds its Projects)
 *   startup       at launch; same as project-open
 *   shutdown      at quit, after Autosave flush, within a budget (~5 s)
 *
 * `runSync` itself refuses runs the folder's setting does not allow. One run
 * per folder at a time; requests during a run are coalesced into a single
 * follow-up. The scheduler never awaits Sync on the save path.
 */

import { runSync, runSyncWithBudget, type SyncDeps, type SyncRunResult, type SyncTrigger } from "./sync-orchestrator.js";
import type { SyncSendMode } from "./sync-remotes-schema.js";
import type { DerivedSyncState } from "./sync-state.js";

export interface SyncSchedulerOptions {
  readonly periodicMs?: number;
  readonly shutdownBudgetMs?: number;
  /** The folder's chosen setting; used only to pace periodic sends. */
  readonly sendMode?: (root: string) => Promise<SyncSendMode>;
}

export const DEFAULT_SCHEDULER_OPTIONS = Object.freeze({
  periodicMs: 10 * 60 * 1000,
  shutdownBudgetMs: 5_000,
});

const TICKS_PER_SEND: Readonly<Partial<Record<SyncSendMode, number>>> = Object.freeze({
  "every-10": 1,
  "every-30": 3,
  "every-60": 6,
});

export interface SchedulerTimers {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const realTimers: SchedulerTimers = {
  setTimeout: (handler, ms) => {
    const handle = setTimeout(handler, ms);
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (handler, ms) => {
    const handle = setInterval(handler, ms);
    handle.unref?.();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export interface SavedChange {
  /** Approximate number of characters changed by this save. */
  readonly chars: number;
  /** True when the save added or removed a file. */
  readonly fileAddedOrRemoved: boolean;
}

interface FolderState {
  savedSinceSync: boolean;
  /** Its saves are not reported (Workdesk, Shelf), so it may always have something unsent. */
  unreported: boolean;
  /** Counts saves, so a save during a run is not marked as sent by it. */
  saves: number;
  ticks: number;
  running: Promise<SyncRunResult> | null;
  abort: AbortController | null;
  rerun: SyncTrigger | null;
  last: SyncRunResult | null;
}

export type SyncStateListener = (root: string, state: DerivedSyncState, run: SyncRunResult | null) => void;

export class SyncScheduler {
  private readonly folders = new Map<string, FolderState>();
  private readonly options: Required<SyncSchedulerOptions>;
  private periodicHandle: unknown = null;
  private started = false;
  private stopped = false;
  private readonly listeners = new Set<SyncStateListener>();

  constructor(
    private readonly deps: SyncDeps,
    options: SyncSchedulerOptions = {},
    private readonly timers: SchedulerTimers = realTimers,
    private readonly run: typeof runSync = runSync,
    private readonly runBudgeted: typeof runSyncWithBudget = runSyncWithBudget,
  ) {
    this.options = { ...DEFAULT_SCHEDULER_OPTIONS, sendMode: async () => "manual", ...options };
  }

  onStateChange(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private folder(root: string): FolderState {
    let state = this.folders.get(root);
    if (!state) {
      state = { savedSinceSync: false, unreported: false, saves: 0, ticks: 0, running: null, abort: null, rerun: null, last: null };
      this.folders.set(root, state);
    }
    return state;
  }

  /** Begin periodic checks. */
  start(): void {
    this.started = true;
    if (this.periodicHandle || this.stopped) return;
    this.periodicHandle = this.timers.setInterval(() => this.periodicTick(), this.options.periodicMs);
  }

  /** Called by Autosave after every successful save. Never awaits Sync. */
  noteSaved(root: string, _change: SavedChange): void {
    if (this.stopped) return;
    const state = this.folder(root);
    state.savedSinceSync = true;
    state.saves += 1;
    // What was "synced" no longer is until the next send.
    if (state.last?.state.state === "SYNCED" && !state.running) {
      state.last = { ...state.last, state: { state: "LOCAL_ONLY_SAVED", reviewCause: null } };
      this.emit(root, state.last.state, state.last);
    }
  }

  /** Include a folder whose saves are not reported in periodic and quit sends. */
  watch(root: string): void {
    if (!this.stopped) this.folder(root).unreported = true;
  }

  /** Record a run completed outside the scheduler (e.g. destination creation). */
  recordResult(root: string, result: SyncRunResult): void {
    if (this.stopped) return;
    const state = this.folder(root);
    state.last = result;
    if (result.state.state === "SYNCED") state.savedSinceSync = false;
  }

  /** Mark a folder as having unsent local commits (e.g. across restart). */
  markUnsent(root: string): void {
    if (!this.stopped) this.folder(root).savedSinceSync = true;
  }

  private periodicTick(): void {
    for (const [root, state] of this.folders) {
      if (!state.savedSinceSync && !state.unreported) continue;
      void this.options.sendMode(root).then((mode) => {
        if (this.stopped) return;
        const due = TICKS_PER_SEND[mode];
        if (due === undefined) {
          state.ticks = 0;
          return;
        }
        state.ticks += 1;
        if (state.ticks >= due) {
          state.ticks = 0;
          void this.request(root, "periodic");
        }
      }).catch(() => undefined);
    }
  }

  /** Explicit, project-open and startup triggers. Resolves when the run ends; callers may ignore it. */
  request(root: string, trigger: SyncTrigger): Promise<SyncRunResult> {
    const state = this.folder(root);
    if (state.running) {
      state.rerun = trigger;
      return state.running;
    }
    this.emit(root, { state: "SYNCING", reviewCause: null }, null);
    const baseline = state.saves;
    const abort = new AbortController();
    state.abort = abort;
    state.running = this.run(root, this.deps, { trigger, signal: abort.signal }).then((result) => {
      // A run the folder's setting refused did nothing: keep what is known.
      const refused = result.action === "skipped" && result.code === null && result.state.state === "PENDING";
      const savedDuringRun = state.saves !== baseline;
      if (!refused || !state.last) {
        state.last = result.state.state === "SYNCED" && savedDuringRun
          ? { ...result, state: { state: "LOCAL_ONLY_SAVED", reviewCause: null } }
          : result;
      }
      if (result.state.state === "SYNCED" && !savedDuringRun) state.savedSinceSync = false;
      return result;
    }).finally(() => {
      state.running = null;
      state.abort = null;
      if (state.last) this.emit(root, state.last.state, state.last);
      const next = state.rerun;
      state.rerun = null;
      if (next && !this.stopped) void this.request(root, next);
    });
    return state.running;
  }

  /** Project-open / startup: start a run without making the caller wait. */
  folderOpened(root: string, trigger: "project-open" | "startup" = "project-open"): void {
    if (this.stopped) return;
    void this.request(root, trigger);
  }

  folderClosed(root: string): void {
    const state = this.folders.get(root);
    if (state && !state.running) this.folders.delete(root);
  }

  isRunning(root: string): boolean {
    return Boolean(this.folders.get(root)?.running);
  }

  lastResult(root: string): SyncRunResult | null {
    return this.folders.get(root)?.last ?? null;
  }

  /**
   * Quit: stop timers, then give each folder with unsent saves one budgeted
   * run. Resolves within roughly the budget no matter what the network does.
   */
  async shutdown(): Promise<void> {
    this.stopped = true;
    if (this.periodicHandle) this.timers.clearInterval(this.periodicHandle);
    this.periodicHandle = null;
    const runs: Promise<unknown>[] = [];
    for (const [root, state] of this.folders) {
      if (state.running) {
        // Let it finish within the budget, then stop it so it releases its lock.
        const abort = state.abort;
        this.timers.setTimeout(() => abort?.abort(), this.options.shutdownBudgetMs);
        runs.push(state.running.catch(() => undefined));
      } else if (state.savedSinceSync || state.unreported) {
        runs.push(this.runBudgeted(root, this.deps, "shutdown", this.options.shutdownBudgetMs).catch(() => undefined));
      }
    }
    const budget = new Promise((resolve) => {
      this.timers.setTimeout(() => resolve(undefined), this.options.shutdownBudgetMs + 250);
    });
    await Promise.race([Promise.allSettled(runs), budget]);
  }

  /** Re-enable scheduling when application quit is aborted after shutdown(). */
  resume(): void {
    if (!this.stopped) return;
    this.stopped = false;
    if (this.started) this.start();
  }

  private emit(root: string, state: DerivedSyncState, run: SyncRunResult | null): void {
    for (const listener of this.listeners) {
      try {
        listener(root, state, run);
      } catch {
        // A broken listener must not affect Sync.
      }
    }
  }
}
