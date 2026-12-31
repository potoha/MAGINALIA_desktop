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

describe("SyncScheduler triggers (SYNC-21)", () => {
  it("manual (the default) never starts a run by itself", async () => {
    const h = harness();
    h.scheduler.start();
    h.scheduler.noteSaved("/r", { chars: 500, fileAddedOrRemoved: true });
    h.timers.advance(3 * 60 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual([]);
  });

  it.each([["every-10", 10], ["every-30", 30], ["every-60", 60]] as const)("%s: sends after the chosen interval, only with unsent saves", async (mode, minutes) => {
    const h = harness({ sendMode: async () => mode });
    h.scheduler.start();
    h.scheduler.noteSaved("/r", { chars: 1, fileAddedOrRemoved: false });
    for (let elapsed = 10; elapsed < minutes; elapsed += 10) {
      h.timers.advance(10 * 60 * 1000);
      await flush();
    }
    expect(h.calls).toEqual([]);
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["periodic"]);
    h.timers.advance(2 * 60 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["periodic"]);
  });

  it("a watched folder (Workdesk, Shelf) is checked at each interval and at quit", async () => {
    const h = harness({ sendMode: async () => "every-10" });
    h.scheduler.start();
    h.scheduler.watch("/w");
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["periodic"]);
    await h.scheduler.shutdown();
    expect(h.budgeted).toEqual(["shutdown"]);
  });

  it("a save after a send stops reading as synced", async () => {
    const h = harness();
    await h.scheduler.request("/r", "explicit");
    h.scheduler.noteSaved("/r", { chars: 1, fileAddedOrRemoved: false });
    expect(h.scheduler.lastResult("/r")?.state.state).toBe("LOCAL_ONLY_SAVED");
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
    void h.scheduler.request("/r", "periodic");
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

  it("keeps LOCAL_ONLY_SAVED when a save happens during an in-flight sync", async () => {
    const h = harness();
    h.hold(true);
    const seen: string[] = [];
    h.scheduler.onStateChange((_root, state) => seen.push(state.state));
    const running = h.scheduler.request("/r", "periodic");
    h.scheduler.noteSaved("/r", { chars: 5, fileAddedOrRemoved: false });
    h.hold(false);
    h.release();
    await running;
    expect(h.scheduler.lastResult("/r")?.state.state).toBe("LOCAL_ONLY_SAVED");
    expect(seen).toEqual(["SYNCING", "LOCAL_ONLY_SAVED"]);
  });

  it("does not accumulate ticks while manual before switching to every-60", async () => {
    let mode: "manual" | "every-60" = "manual";
    const h = harness({ sendMode: async () => mode });
    h.scheduler.start();
    h.scheduler.noteSaved("/r", { chars: 1, fileAddedOrRemoved: false });
    for (let i = 0; i < 5; i += 1) {
      h.timers.advance(10 * 60 * 1000);
      await flush();
    }
    mode = "every-60";
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual([]);
    for (let i = 0; i < 5; i += 1) {
      h.timers.advance(10 * 60 * 1000);
      await flush();
    }
    expect(h.calls).toEqual(["periodic"]);
  });

  it("markUnsent triggers a shutdown send and recordResult keeps SYNCED after setup", async () => {
    const h = harness();
    h.scheduler.recordResult("/r", synced());
    expect(h.scheduler.lastResult("/r")?.state.state).toBe("SYNCED");
    h.scheduler.markUnsent("/r");
    await h.scheduler.shutdown();
    expect(h.budgeted).toEqual(["shutdown"]);
  });

  it("resumes noteSaved, periodic ticks, and folderOpened after an aborted shutdown when previously started", async () => {
    const h = harness({ sendMode: async () => "every-10" });
    h.scheduler.start();
    await h.scheduler.shutdown();
    h.scheduler.noteSaved("/r", { chars: 1, fileAddedOrRemoved: false });
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual([]);

    h.scheduler.resume();
    h.scheduler.noteSaved("/r", { chars: 2, fileAddedOrRemoved: false });
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual(["periodic"]);
    h.scheduler.folderOpened("/r");
    await flush();
    expect(h.calls).toEqual(["periodic", "project-open"]);
  });

  it("resumes noteSaved and folderOpened without starting periodic ticks if start() was not called", async () => {
    const h = harness({ sendMode: async () => "every-10" });
    await h.scheduler.shutdown();
    h.scheduler.resume();
    h.scheduler.noteSaved("/r", { chars: 1, fileAddedOrRemoved: false });
    h.timers.advance(10 * 60 * 1000);
    await flush();
    expect(h.calls).toEqual([]);
    h.scheduler.folderOpened("/r");
    await flush();
    expect(h.calls).toEqual(["project-open"]);
  });
});
