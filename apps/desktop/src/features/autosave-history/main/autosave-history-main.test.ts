import { promises as fs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, describe, expect, it } from "vitest";

import { AUTOSAVE_REF, MAIN_REF, gitFs } from "../../../repository-local-history";
import { TempDirs, makeHistoryRoot, writeFile } from "../../../sync/sync-fixtures.test-helper";
import {
  AUTOSAVE_EXPORT_CHANNEL,
  AUTOSAVE_LIST_CHANNEL,
  AUTOSAVE_NOTE_SAVED_CHANNEL,
  AUTOSAVE_RECORD_NOW_CHANNEL,
  isAutosaveExportRequest,
  type AutosaveActionResult,
  type AutosaveListResult
} from "../shared/ipc-contract";
import { registerAutosaveHistoryMain } from "./autosave-history-main";

const temp = new TempDirs();
afterAll(() => temp.cleanup());

function fakeIpc() {
  const handlers = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
  return {
    handlers,
    handle(channel: string, listener: (event: { sender: object }, ...args: unknown[]) => unknown) { handlers.set(channel, listener); },
    removeHandler(channel: string) { handlers.delete(channel); },
    invoke<T>(sender: object, channel: string, ...args: unknown[]): Promise<T> {
      return Promise.resolve(handlers.get(channel)!({ sender }, ...args)) as Promise<T>;
    }
  };
}

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let next = 1;
  return {
    pending,
    setTimeout: (fn: () => void) => { const id = next++; pending.set(id, fn); return id; },
    clearTimeout: (id: unknown) => { pending.delete(id as number); },
    fireAll: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach((fn) => fn()); }
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

async function refOf(root: string, ref: string): Promise<string | null> {
  try { return await git.resolveRef({ fs: gitFs(), dir: root, ref }); } catch { return null; }
}

describe("autosave history main (#64 layer 2)", () => {
  it("checkpoints after the interval while saving, records on demand, lists, exports, and flushes at quit", async () => {
    const ipc = fakeIpc();
    const timers = fakeTimers();
    const trusted = {};
    const root = await makeHistoryRoot(temp, "project", "細かい履歴");
    const exportTarget = await temp.make("maginalia-export-");
    const registration = registerAutosaveHistoryMain({
      ipcMain: ipc,
      resolveProjectRoot: async (_owner, id) => (id === "p1" ? { kind: "resolved", canonicalRoot: root } : { kind: "error" }),
      chooseEmptyFolder: async () => exportTarget,
      isTrustedSender: (sender) => sender === trusted,
      timers
    });
    const main = await refOf(root, MAIN_REF);

    await writeFile(root, "manuscript.md", "# 一\n");
    await ipc.invoke(trusted, AUTOSAVE_NOTE_SAVED_CHANNEL, { projectId: "p1" });
    await ipc.invoke(trusted, AUTOSAVE_NOTE_SAVED_CHANNEL, { projectId: "p1" });
    expect(timers.pending.size).toBe(1);
    expect(await refOf(root, AUTOSAVE_REF)).toBeNull();
    timers.fireAll();
    await settle();
    const first = await refOf(root, AUTOSAVE_REF);
    expect(first).not.toBeNull();

    await writeFile(root, "manuscript.md", "# 二\n");
    const recorded = await ipc.invoke<AutosaveActionResult>(trusted, AUTOSAVE_RECORD_NOW_CHANNEL, { projectId: "p1" });
    expect(recorded).toEqual({ ok: true, message: "細かい履歴に記録しました。" });
    const again = await ipc.invoke<AutosaveActionResult>(trusted, AUTOSAVE_RECORD_NOW_CHANNEL, { projectId: "p1" });
    expect(again.message).toBe("前回の記録から変更はありません。");

    const listed = await ipc.invoke<AutosaveListResult>(trusted, AUTOSAVE_LIST_CHANNEL, { projectId: "p1" });
    if (listed.kind !== "listed") throw new Error("not listed");
    expect(listed.entries.map((e) => e.autosave)).toEqual([true, true, false]);
    expect(JSON.stringify(listed)).not.toMatch(/[0-9a-f]{40}/);
    expect(JSON.stringify(listed)).not.toContain(root);

    const exported = await ipc.invoke<AutosaveActionResult>(trusted, AUTOSAVE_EXPORT_CHANNEL, { projectId: "p1", index: 1 });
    expect(exported.ok).toBe(true);
    expect(await fs.readFile(join(exportTarget, "manuscript.md"), "utf8")).toBe("# 一\n");

    await writeFile(root, "manuscript.md", "# 三\n");
    await ipc.invoke(trusted, AUTOSAVE_NOTE_SAVED_CHANNEL, { projectId: "p1" });
    await registration.flushAll();
    const files = await git.readBlob({ fs: gitFs(), dir: root, oid: (await refOf(root, AUTOSAVE_REF))!, filepath: "manuscript.md" });
    expect(Buffer.from(files.blob).toString("utf8")).toBe("# 三\n");
    expect(await refOf(root, MAIN_REF)).toBe(main);

    // Untrusted senders and unknown projects get nothing.
    expect((await ipc.invoke<AutosaveListResult>({}, AUTOSAVE_LIST_CHANNEL, { projectId: "p1" })).kind).toBe("error");
    expect((await ipc.invoke<AutosaveActionResult>(trusted, AUTOSAVE_RECORD_NOW_CHANNEL, { projectId: "zz" })).ok).toBe(false);
    registration.dispose();
    expect(ipc.handlers.size).toBe(0);
  });

  it("a folder without History is skipped quietly and nothing is written", async () => {
    const ipc = fakeIpc();
    const root = await makeHistoryRoot(temp, "project", "履歴なし", undefined, { withoutHistory: true });
    const trusted = {};
    registerAutosaveHistoryMain({
      ipcMain: ipc,
      resolveProjectRoot: async () => ({ kind: "resolved", canonicalRoot: root }),
      chooseEmptyFolder: async () => null,
      isTrustedSender: (sender) => sender === trusted,
      timers: fakeTimers()
    });
    const result = await ipc.invoke<AutosaveActionResult>(trusted, AUTOSAVE_RECORD_NOW_CHANNEL, { projectId: "p1" });
    expect(result.ok).toBe(false);
    await expect(fs.lstat(join(root, ".git"))).rejects.toThrow();
  });

  it("validates requests", () => {
    expect(isAutosaveExportRequest({ projectId: "p1", index: 0 })).toBe(true);
    expect(isAutosaveExportRequest({ projectId: "p1", index: -1 })).toBe(false);
    expect(isAutosaveExportRequest({ projectId: "p1", index: 0, path: "/x" })).toBe(false);
  });
});
