// 仕様: WBN-05
import { describe, expect, it, vi } from "vitest";
import {
  ACTIVE_EXO_STORAGE_KEY,
  exoSwitchConfirmMessage,
  readActiveExo,
  requestExoSwitch,
  writeActiveExo,
  type ActiveExoStorage,
  type ExoSwitchDeps
} from "./exo-selection";

function memory(initial?: string): ActiveExoStorage & { value: string | null } {
  const store = { value: initial ?? null } as ActiveExoStorage & { value: string | null };
  store.getItem = (key) => (key === ACTIVE_EXO_STORAGE_KEY ? store.value : null);
  store.setItem = (key, value) => { if (key === ACTIVE_EXO_STORAGE_KEY) store.value = value; };
  return store;
}

describe("active exo storage", () => {
  it("uses the documented key", () => {
    expect(ACTIVE_EXO_STORAGE_KEY).toBe("maginalia.exo.active.v1");
  });

  it("reads natural and classic; anything else reads natural", () => {
    expect(readActiveExo(memory("natural"))).toBe("natural");
    expect(readActiveExo(memory("classic"))).toBe("classic");
    for (const bad of [undefined, "", "rescue", "Natural", "{\"exo\":\"natural\"}", "null"]) {
      expect(readActiveExo(memory(bad))).toBe("natural");
    }
    expect(readActiveExo(null)).toBe("natural");
    expect(readActiveExo(undefined)).toBe("natural");
  });

  it("reads natural when storage throws", () => {
    const throwing: ActiveExoStorage = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readActiveExo(throwing)).toBe("natural");
  });

  it("writes and reads back; reports false when it cannot store", () => {
    const store = memory();
    expect(writeActiveExo(store, "natural")).toBe(true);
    expect(store.value).toBe("natural");
    expect(readActiveExo(store)).toBe("natural");
    expect(writeActiveExo(null, "natural")).toBe(false);
    expect(writeActiveExo({ getItem: () => null, setItem: () => { throw new Error("quota"); } }, "natural")).toBe(false);
    // A store that silently drops the write is also a failure.
    expect(writeActiveExo({ getItem: () => null, setItem: () => undefined }, "natural")).toBe(false);
    expect(writeActiveExo(store, "rescue" as never)).toBe(false);
  });
});

function deps(overrides: Partial<ExoSwitchDeps> = {}) {
  const calls: string[] = [];
  const notices: { level: string; message: string }[] = [];
  const value: ExoSwitchDeps = {
    running: "classic",
    confirm: vi.fn(() => { calls.push("confirm"); return true; }),
    flush: vi.fn(async () => { calls.push("flush"); return true; }),
    persist: vi.fn((target) => { calls.push(`persist:${target}`); return true; }),
    reload: vi.fn(() => { calls.push("reload"); }),
    notify: (notice) => { notices.push(notice); },
    ...overrides
  };
  return { value, calls, notices };
}

describe("requestExoSwitch", () => {
  it("confirms, saves, stores, then reloads in that order", async () => {
    const { value, calls, notices } = deps();
    expect(await requestExoSwitch("natural", value)).toBe("reloading");
    expect(calls).toEqual(["confirm", "flush", "persist:natural", "reload"]);
    expect(notices).toEqual([]);
  });

  it("the confirm text names the new screen, the reload, saving, and that documents and output are unaffected", () => {
    const message = exoSwitchConfirmMessage("natural");
    expect(message).toContain("ナチュラル");
    expect(message).toContain("読み直");
    expect(message).toContain("保存");
    expect(message).toContain("PDF・Word");
    expect(message).toContain("今すぐ読み直しますか？");
  });

  it("choosing the running exo is a no-op and asks nothing", async () => {
    const { value, calls } = deps({ running: "natural" });
    expect(await requestExoSwitch("natural", value)).toBe("noop");
    expect(calls).toEqual([]);
  });

  it("an invalid target is a no-op", async () => {
    const { value, calls } = deps();
    expect(await requestExoSwitch("rescue" as never, value)).toBe("noop");
    expect(calls).toEqual([]);
  });

  it("cancelled: nothing is saved, stored or reloaded", async () => {
    const { value, calls, notices } = deps({ confirm: () => false });
    expect(await requestExoSwitch("natural", value)).toBe("cancelled");
    expect(calls).toEqual([]);
    expect(notices).toEqual([]);
  });

  it("cancelled after the settings panel already stored it: says it applies at next start", async () => {
    const { value, notices } = deps({ confirm: () => false, alreadyStored: true });
    expect(await requestExoSwitch("natural", value)).toBe("cancelled");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.level).toBe("info");
    expect(notices[0]!.message).toContain("次に起動");
  });

  it("a throwing confirm counts as cancelled", async () => {
    const { value } = deps({ confirm: () => { throw new Error("blocked"); } });
    expect(await requestExoSwitch("natural", value)).toBe("cancelled");
    expect(value.reload).not.toHaveBeenCalled();
  });

  it("flush failure (false or throw): error notice, no store, no reload", async () => {
    for (const flush of [async () => false, async () => { throw new Error("disk"); }]) {
      const { value, notices } = deps({ flush });
      expect(await requestExoSwitch("natural", value)).toBe("flush-failed");
      expect(value.persist).not.toHaveBeenCalled();
      expect(value.reload).not.toHaveBeenCalled();
      expect(notices).toHaveLength(1);
      expect(notices[0]!.level).toBe("error");
    }
  });

  it("persist failure: error notice and no reload", async () => {
    const { value, notices } = deps({ persist: () => false });
    expect(await requestExoSwitch("classic", { ...value, running: "natural" })).toBe("persist-failed");
    expect(value.reload).not.toHaveBeenCalled();
    expect(notices[0]!.level).toBe("error");
  });

  it("the confirm may be asynchronous", async () => {
    const { value } = deps({ confirm: async () => true });
    expect(await requestExoSwitch("natural", value)).toBe("reloading");
  });
});
