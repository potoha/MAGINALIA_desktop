import { describe, expect, it } from "vitest";

import type { SyncDeps, SyncRunResult, SyncTrigger } from "./sync-orchestrator.js";
import { SyncScheduler, type SchedulerTimers } from "./sync-scheduler.js";

/** Manual clock for timers. */
function manualTimers() {
  let now = 0;
  let next = 1;
  const timeouts = new Map<number, { at: number; fn: () => void }>();
  const intervals = new Map<number, { every: number; at: number; fn: () => void }>();
  const timers: SchedulerTimers & { advance(ms: number): void } = {
    setTimeout: (fn, ms) => {
      const id = next++;
      timeouts.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id) => { timeouts.delete(id as number); },
    setInterval: (fn, ms) => {
      const id = next++;
      intervals.set(id, { every: ms, at: now + ms, fn });
      return id;
    },
    clearInterval: (id) => { intervals.delete(id as number); },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timeouts.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        const dueInterval = [...intervals.values()].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due && !dueInterval) break;
        if (due && (!dueInterval || due[1].at <= dueInterval.at)) {
          now = due[1].at;
          timeouts.delete(due[0]);
          due[1].fn();
        } else if (dueInterval) {
          now = dueInterval.at;
          dueInterval.at += dueInterval.every;
          dueInterval.fn();
        }
      }
      now = end;
    },
  };
  return timers;
}

function synced(): SyncRunResult {
  return { state: { state: "SYNCED", reviewCause: null }, code: null, action: "push", findings: [], warnings: [], localHead: null, remoteHead: null, lastSyncAt: null };
}

function harness(options = {}) {
  const calls: SyncTrigger[] = [];
  const budgeted: SyncTrigger[] = [];
  let resolveRun: (() => void) | null = null;
  let hold = false;
  const run = (async (_root: string, _deps: SyncDeps, opts: { trigger: SyncTrigger }) => {
    calls.push(opts.trigger);
    if (hold) await new Promise<void>((resolve) => { resolveRun = resolve; });
    return synced();
  }) as never;
  const runBudgeted = (async (_root: string, _deps: SyncDeps, trigger: SyncTrigger) => {
    budgeted.push(trigger);
    return synced();
  }) as never;
  const timers = manualTimers();
  const scheduler = new SyncScheduler({} as SyncDeps, options, timers, run, runBudgeted);
  return {
    scheduler,
    timers,
    calls,
    budgeted,
    hold(value: boolean) { hold = value; },
    release() { resolveRun?.(); },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("SyncScheduler triggers", () => {
  it("idle: runs ~15 minutes after the last save, and restarts the wait on each save", async () => {
    const h = harness();
    h.scheduler.noteSaved("/r", { chars: 5, fileAddedOrRemoved: false });
    h.timers.advance(10 * 60 * 1000);
    h.scheduler.noteSaved("/r", { chars: 5, fileAddedOrRemoved: false });
    h.timers.advance(10 * 60 * 1000);
    expect(h.calls).toEqual([]);
    h.timers.advance(5 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["idle"]);
  });

  it("periodic: every 10 minutes only after ~200 chars or a file add/remove", async () => {
    const h = harness();
    h.scheduler.start();
    h.scheduler.noteSaved("/r", { chars: 150, fileAddedOrRemoved: false });
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual([]);
    h.scheduler.noteSaved("/r", { chars: 60, fileAddedOrRemoved: false });
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["periodic"]);
    h.scheduler.noteSaved("/s", { chars: 1, fileAddedOrRemoved: true });
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["periodic", "periodic"]);
  });

  it("project-open does not make the caller wait", async () => {
    const h = harness();
    h.hold(true);
    const started = Date.now();
    h.scheduler.folderOpened("/r");
    expect(Date.now() - started).toBeLessThan(50);
    expect(h.calls).toEqual(["project-open"]);
    h.release();
  });

  it("one run per folder; requests during a run are coalesced into one follow-up", async () => {
    const h = harness();
    h.hold(true);
    const first = h.scheduler.request("/r", "explicit");
    void h.scheduler.request("/r", "idle");
    void h.scheduler.request("/r", "explicit");
    expect(h.calls).toEqual(["explicit"]);
    h.hold(false);
    h.release();
    await first;
    await flush();
    await flush();
    expect(h.calls).toEqual(["explicit", "explicit"]);
  });

  it("shutdown: one budgeted run per folder with unsent saves, then stops all timers", async () => {
    const h = harness();
    h.scheduler.start();
    h.scheduler.noteSaved("/a", { chars: 1, fileAddedOrRemoved: false });
    h.scheduler.noteSaved("/b", { chars: 1, fileAddedOrRemoved: false });
    await h.scheduler.request("/b", "explicit");
    await h.scheduler.shutdown();
    expect(h.budgeted).toEqual(["shutdown"]);
    h.timers.advance(60 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["explicit"]);
  });

  it("emits SYNCING while running and the result afterwards", async () => {
    const h = harness();
    const seen: string[] = [];
    h.scheduler.onStateChange((_root, state) => seen.push(state.state));
    await h.scheduler.request("/r", "explicit");
    await flush();
    expect(seen).toEqual(["SYNCING", "SYNCED"]);
  });
});
