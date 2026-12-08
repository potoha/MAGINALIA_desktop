/**
 * When Sync runs (#65 S8 triggers, with the 2026-11-29 additions from #74).
 *
 *   explicit      `maginalia.sync.now`                         immediately
 *   idle          ~15 min after the last save, if anything changed
 *   periodic      every n min (default 10) when, since the last sync,
 *                 ~200+ characters were saved or a file was added/removed
 *   project-open  when a folder opens; never awaited by the open itself
 *   startup       at launch; same as project-open (local ahead → send)
 *   shutdown      at quit, after Autosave flush, within a budget (~5 s)
 *
 * One run per folder at a time; requests during a run are coalesced into a
 * single follow-up. The scheduler never awaits Sync on the save path.
 */

import { runSync, runSyncWithBudget, type SyncDeps, type SyncRunResult, type SyncTrigger } from "./sync-orchestrator.js";
import type { DerivedSyncState } from "./sync-state.js";

export interface SyncSchedulerOptions {
  readonly idleMs?: number;
  readonly periodicMs?: number;
  readonly periodicMinChars?: number;
  readonly shutdownBudgetMs?: number;
}

export const DEFAULT_SCHEDULER_OPTIONS = Object.freeze({
  idleMs: 15 * 60 * 1000,
  periodicMs: 10 * 60 * 1000,
  periodicMinChars: 200,
  shutdownBudgetMs: 5_000,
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
  idleTimer: unknown;
  pendingChars: number;
  pendingFileChange: boolean;
  savedSinceSync: boolean;
  running: Promise<SyncRunResult> | null;
  rerun: SyncTrigger | null;
  last: SyncRunResult | null;
  syncing: boolean;
}

export type SyncStateListener = (root: string, state: DerivedSyncState, run: SyncRunResult | null) => void;

export class SyncScheduler {
  private readonly folders = new Map<string, FolderState>();
  private readonly options: Required<SyncSchedulerOptions>;
  private periodicHandle: unknown = null;
  private stopped = false;
  private readonly listeners = new Set<SyncStateListener>();

  constructor(
    private readonly deps: SyncDeps,
    options: SyncSchedulerOptions = {},
    private readonly timers: SchedulerTimers = realTimers,
    private readonly run: typeof runSync = runSync,
    private readonly runBudgeted: typeof runSyncWithBudget = runSyncWithBudget,
  ) {
    this.options = { ...DEFAULT_SCHEDULER_OPTIONS, ...options };
  }

  onStateChange(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private folder(root: string): FolderState {
    let state = this.folders.get(root);
    if (!state) {
      state = { idleTimer: null, pendingChars: 0, pendingFileChange: false, savedSinceSync: false, running: null, rerun: null, last: null, syncing: false };
      this.folders.set(root, state);
    }
    return state;
  }

  /** Begin periodic checks. */
  start(): void {
    if (this.periodicHandle || this.stopped) return;
    this.periodicHandle = this.timers.setInterval(() => this.periodicTick(), this.options.periodicMs);
  }

  /** Called by Autosave after every successful save. Never awaits Sync. */
  noteSaved(root: string, change: SavedChange): void {
    if (this.stopped) return;
    const state = this.folder(root);
    state.pendingChars += Math.max(0, Math.floor(change.chars));
    state.pendingFileChange ||= change.fileAddedOrRemoved;
    state.savedSinceSync = true;
    if (state.idleTimer) this.timers.clearTimeout(state.idleTimer);
    state.idleTimer = this.timers.setTimeout(() => {
      state.idleTimer = null;
      if (state.savedSinceSync) void this.request(root, "idle");
    }, this.options.idleMs);
  }

  private periodicTick(): void {
    for (const [root, state] of this.folders) {
      if (state.pendingChars >= this.options.periodicMinChars || state.pendingFileChange) {
        void this.request(root, "periodic");
      }
    }
  }

  /** Explicit, project-open and startup triggers. Resolves when the run ends; callers may ignore it. */
  request(root: string, trigger: SyncTrigger): Promise<SyncRunResult> {
    const state = this.folder(root);
    if (state.running) {
      state.rerun = trigger;
      return state.running;
    }
    state.syncing = true;
    this.emit(root, { state: "SYNCING", reviewCause: null }, null);
    const baselineChars = state.pendingChars;
    const baselineFile = state.pendingFileChange;
    state.running = this.run(root, this.deps, { trigger }).then((result) => {
      state.last = result;
      if (result.state.state === "SYNCED") {
        state.pendingChars = Math.max(0, state.pendingChars - baselineChars);
        if (baselineFile) state.pendingFileChange = false;
        state.savedSinceSync = state.pendingChars > 0 || state.pendingFileChange;
      }
      return result;
    }).finally(() => {
      state.running = null;
      state.syncing = false;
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
    if (state?.idleTimer) this.timers.clearTimeout(state.idleTimer);
    if (state && !state.running) this.folders.delete(root);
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
      if (state.idleTimer) this.timers.clearTimeout(state.idleTimer);
      state.idleTimer = null;
      if (!state.savedSinceSync || state.running) continue;
      runs.push(this.runBudgeted(root, this.deps, "shutdown", this.options.shutdownBudgetMs).catch(() => undefined));
    }
    const budget = new Promise((resolve) => {
      this.timers.setTimeout(() => resolve(undefined), this.options.shutdownBudgetMs + 250);
    });
    await Promise.race([Promise.allSettled(runs), budget]);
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
