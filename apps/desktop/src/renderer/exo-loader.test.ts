import { describe, expect, it, vi } from "vitest";
import type { ExoId, ExoModule, ExoProtocol } from "@maginalia/exo-protocol";
import { startExo, type ExoLoaderDeps } from "./exo-loader";

interface FakeRoot { dataset: Record<string, string>; removed: boolean; remove(): void }

function harness(overrides: Partial<ExoLoaderDeps> = {}, modules?: { natural?: ExoModule; simple?: ExoModule; rescue?: ExoModule }) {
  const log: string[] = [];
  const roots: FakeRoot[] = [];
  const reports: string[] = [];
  const natural: ExoModule = modules?.natural ?? { activate: () => { log.push("natural.activate"); return () => { log.push("natural.deactivate"); }; } };
  const simple: ExoModule = modules?.simple ?? { activate: () => { log.push("simple.activate"); return () => { log.push("simple.deactivate"); }; } };
  const rescue: ExoModule = modules?.rescue ?? { activate: () => { log.push("rescue.activate"); return () => { log.push("rescue.deactivate"); }; } };
  const deps: ExoLoaderDeps = {
    selected: "natural",
    rescueKeyPressed: false,
    modules: { natural, simple, rescue },
    createExo: (id: ExoId) => { log.push(`createExo:${id}`); return { exoId: id } as ExoProtocol; },
    createRoot: () => {
      const root: FakeRoot = { dataset: {}, removed: false, remove() { root.removed = true; } };
      roots.push(root);
      return root as unknown as HTMLElement;
    },
    hideClassicShell: () => { log.push("hide"); },
    showClassicShell: () => { log.push("show"); },
    report: (message) => { reports.push(message); },
    ...overrides
  };
  return { deps, log, roots, reports };
}

describe("startExo", () => {
  it("classic with no key does nothing", async () => {
    const h = harness({ selected: "classic" });
    const started = await startExo(h.deps);
    expect(started.running).toBe("classic");
    expect(h.log).toEqual([]);
    expect(h.roots).toHaveLength(0);
  });

  it("natural: hides the shell, activates with a natural host, and stop() restores everything", async () => {
    const h = harness();
    const started = await startExo(h.deps);
    expect(started.running).toBe("natural");
    expect(h.log).toEqual(["hide", "createExo:natural", "natural.activate"]);
    expect(h.roots[0]!.dataset.exoRescueReason).toBeUndefined();
    started.stop();
    expect(h.log.slice(3)).toEqual(["natural.deactivate", "show"]);
    expect(h.roots[0]!.removed).toBe(true);
  });

  it("simple: starts the module of the chosen exo, with a host of its own", async () => {
    const h = harness({ selected: "simple" });
    const started = await startExo(h.deps);
    expect(started.running).toBe("simple");
    expect(h.log).toEqual(["hide", "createExo:simple", "simple.activate"]);
  });

  it("simple failing falls back to rescue, not to natural", async () => {
    const h = harness({ selected: "simple" }, { simple: { activate: () => Promise.reject(new Error("chunk")) } });
    expect((await startExo(h.deps)).running).toBe("rescue");
    expect(h.log).not.toContain("natural.activate");
    expect(h.roots.at(-1)!.dataset.exoRescueReason).toBe("failed");
  });

  it("version mismatch: rescue with reason version, natural never activated", async () => {
    const h = harness({ protocolVersion: "2.0" });
    // rescue's range also rejects 2.0, so allow it to be satisfied separately.
    const h2 = harness({ protocolVersion: "1.5", ranges: { natural: "^1.9", simple: "^1.0", rescue: "^1.0" } });
    const started = await startExo(h2.deps);
    expect(started.running).toBe("rescue");
    expect(h2.log).toContain("rescue.activate");
    expect(h2.log).not.toContain("natural.activate");
    expect(h2.roots[0]!.dataset.exoRescueReason).toBe("version");
    // Both ranges rejected: classic is shown and the error reported.
    const started2 = await startExo(h.deps);
    expect(started2.running).toBe("classic");
    expect(h.reports).toHaveLength(1);
    expect(h.log).toEqual(["show"]);
  });

  it("natural activate throws: partial root removed, rescue with reason failed, error reported", async () => {
    const h = harness({}, { natural: { activate: () => { throw new Error("boom"); } } });
    const started = await startExo(h.deps);
    expect(started.running).toBe("rescue");
    expect(h.roots).toHaveLength(2);
    expect(h.roots[0]!.removed).toBe(true);
    expect(h.roots[1]!.dataset.exoRescueReason).toBe("failed");
    expect(h.reports[0]).toContain("boom");
  });

  it("natural activate rejects: same recovery as a throw", async () => {
    const h = harness({}, { natural: { activate: () => Promise.reject(new Error("late")) } });
    const started = await startExo(h.deps);
    expect(started.running).toBe("rescue");
    expect(h.roots[0]!.removed).toBe(true);
    expect(h.roots[1]!.dataset.exoRescueReason).toBe("failed");
  });

  it("rescue key: rescue with reason key, even when classic is selected", async () => {
    const h = harness({ selected: "classic", rescueKeyPressed: true });
    const started = await startExo(h.deps);
    expect(started.running).toBe("rescue");
    expect(h.roots[0]!.dataset.exoRescueReason).toBe("key");
    expect(h.log).not.toContain("natural.activate");
  });

  it("rescue also fails: classic shell is shown again and the error reported", async () => {
    const h = harness({ rescueKeyPressed: true }, { rescue: { activate: () => { throw new Error("no rescue"); } } });
    const started = await startExo(h.deps);
    expect(started.running).toBe("classic");
    expect(h.log[h.log.length - 1]).toBe("show");
    expect(h.reports.some((message) => message.includes("no rescue"))).toBe(true);
    expect(h.roots[0]!.removed).toBe(true);
  });

  it("natural and rescue both failing ends on classic", async () => {
    const fail: ExoModule = { activate: () => { throw new Error("x"); } };
    const h = harness({}, { natural: fail, rescue: fail });
    expect((await startExo(h.deps)).running).toBe("classic");
    expect(h.log[h.log.length - 1]).toBe("show");
    expect(h.reports).toHaveLength(2);
  });

  it("a rescue run's stop() shows the classic shell again", async () => {
    const show = vi.fn();
    const h = harness({ rescueKeyPressed: true, showClassicShell: show });
    (await startExo(h.deps)).stop();
    expect(show).toHaveBeenCalledTimes(1);
  });
});
