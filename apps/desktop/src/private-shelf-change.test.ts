// 仕様: REV-36
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { serializeFolderMarker } from "@maginalia/repository-core";
import { ConfiguredPrivateShelf } from "./configured-private-shelf";
import { LibraryService, type ActivePrivateShelfResult } from "./library-service";
import {
  createPrivateShelfChanger,
  inspectPrivateShelfCandidate,
  isRegisteredPrivateShelf,
  privateShelfChangeConfirmationText,
  type PrivateShelfChangeDependencies,
} from "./private-shelf-change";
import { PRIVATE_SHELF_CHANGE_OUTCOMES, type PrivateShelfStatus } from "./private-shelf-status";
import { SHELF_LOCATION_FILE_NAME, ShelfLocationRegistry } from "./shelf-location-registry";

const OWNER = {};
const CURRENT: PrivateShelfStatus = { state: "configured", displayName: "現在の棚", registryValue: "/old", activeRoot: "/old", matches: true };
const MARKER_ID = "11111111-1111-4111-8111-111111111111";
const OPENED = { kind: "private-shelf", canonicalRoot: "/new/日本語の棚", folderIdentityId: MARKER_ID } as unknown as ActivePrivateShelfResult;

function makeDependencies(overrides: Partial<PrivateShelfChangeDependencies> = {}) {
  const calls = {
    pick: vi.fn(),
    inspect: vi.fn(),
    confirm: vi.fn(),
    notify: vi.fn(),
    apply: vi.fn(),
    settle: vi.fn(),
    log: vi.fn(),
  };
  const dependencies: PrivateShelfChangeDependencies = {
    getOwner: () => OWNER,
    pickFolder: async () => { calls.pick(); return { canceled: false, filePaths: ["/new/日本語の棚"] }; },
    inspectCandidate: async (folder) => {
      calls.inspect(folder);
      return { kind: "valid", candidate: { canonicalRoot: "/new/日本語の棚", name: "新しい棚", markerId: MARKER_ID } };
    },
    isRegisteredPrivateShelf: async () => false,
    getStatus: async () => CURRENT,
    confirm: async (request) => { calls.confirm(request); return true; },
    notify: async (notice) => { calls.notify(notice); },
    apply: async (owner, folder) => { calls.apply(owner, folder); return OPENED; },
    settle: async (owner, changed) => { calls.settle(owner, changed); },
    log: (outcome) => calls.log(outcome),
    ...overrides,
  };
  return { dependencies, calls };
}

describe("createPrivateShelfChanger", () => {
  it("changes nothing when the folder picker is cancelled", async () => {
    const { dependencies, calls } = makeDependencies({ pickFolder: async () => ({ canceled: true, filePaths: [] }) });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toEqual({ changed: false, outcome: "cancelled", status: CURRENT });
    expect(calls.inspect).not.toHaveBeenCalled();
    expect(calls.confirm).not.toHaveBeenCalled();
    expect(calls.apply).not.toHaveBeenCalled();
    expect(calls.settle).not.toHaveBeenCalled();
  });

  it("treats anything but exactly one picked folder as cancelled", async () => {
    for (const filePaths of [[], ["/a", "/b"]]) {
      const { dependencies, calls } = makeDependencies({ pickFolder: async () => ({ canceled: false, filePaths }) });
      await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: false, outcome: "cancelled" });
      expect(calls.apply).not.toHaveBeenCalled();
    }
  });

  it("shows an error and changes nothing when the folder is not an existing Shelf", async () => {
    const { dependencies, calls } = makeDependencies({ inspectCandidate: async () => ({ kind: "invalid" }) });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toMatchObject({ changed: false, outcome: "invalid-folder" });
    expect(calls.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    expect(calls.confirm).not.toHaveBeenCalled();
    expect(calls.apply).not.toHaveBeenCalled();
    expect(calls.settle).not.toHaveBeenCalled();
  });

  it("reports an unchanged selection without asking again when the registered Shelf is already open", async () => {
    const { dependencies, calls } = makeDependencies({ isRegisteredPrivateShelf: async () => true });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toMatchObject({ changed: false, outcome: "unchanged" });
    expect(calls.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "info" }));
    expect(calls.confirm).not.toHaveBeenCalled();
    expect(calls.apply).not.toHaveBeenCalled();
  });

  it("also reports unchanged when the Desktop has not opened a Shelf yet (matches is undefined)", async () => {
    const unopened: PrivateShelfStatus = { state: "configured", displayName: "現在の棚", registryValue: "/old" };
    const { dependencies, calls } = makeDependencies({ getStatus: async () => unopened, isRegisteredPrivateShelf: async () => true });
    await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: false, outcome: "unchanged" });
    expect(calls.confirm).not.toHaveBeenCalled();
    expect(calls.apply).not.toHaveBeenCalled();
  });

  it("still asks when the registered Shelf is picked but the open Shelf differs (a mismatch to repair)", async () => {
    const mismatch: PrivateShelfStatus = { ...CURRENT, matches: false, activeRoot: "/other" };
    const { dependencies, calls } = makeDependencies({ getStatus: async () => mismatch, isRegisteredPrivateShelf: async () => true });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toMatchObject({ changed: true, outcome: "changed" });
    expect(calls.confirm).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the confirmation is declined", async () => {
    const { dependencies, calls } = makeDependencies({ confirm: async (request) => { calls.confirm(request); return false; } });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toEqual({ changed: false, outcome: "declined", status: CURRENT });
    expect(calls.apply).not.toHaveBeenCalled();
    expect(calls.settle).not.toHaveBeenCalled();
  });

  it("passes the current status, the new name and the picked folder to the confirmation", async () => {
    const { dependencies, calls } = makeDependencies();
    await createPrivateShelfChanger(dependencies)();
    expect(calls.confirm).toHaveBeenCalledWith({ current: CURRENT, newName: "新しい棚", newPath: "/new/日本語の棚" });
  });

  it("applies the picked folder (not the canonical one), settles with changed=true and reports the new status", async () => {
    let status: PrivateShelfStatus = CURRENT;
    const next: PrivateShelfStatus = { state: "configured", displayName: "新しい棚", registryValue: "/new/日本語の棚", matches: true };
    const { dependencies, calls } = makeDependencies({
      getStatus: async () => status,
      apply: async (owner, folder) => { calls.apply(owner, folder); status = next; return OPENED; },
    });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toEqual({ changed: true, outcome: "changed", status: next });
    expect(calls.apply).toHaveBeenCalledWith(OWNER, "/new/日本語の棚");
    expect(calls.settle).toHaveBeenCalledWith(OWNER, true);
    expect(calls.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "info", message: "Shelf を「新しい棚」に変更しました。" }));
    expect(calls.log).toHaveBeenCalledWith("changed");
  });

  it("reports failure, re-aligns the owner and says nothing changed when apply fails", async () => {
    const failed: ActivePrivateShelfResult = { kind: "error", code: "invalid-library-config", message: "C:\\secret\\path" };
    const { dependencies, calls } = makeDependencies({ apply: async () => failed });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toMatchObject({ changed: false, outcome: "failed" });
    expect(calls.settle).toHaveBeenCalledWith(OWNER, false);
    const notice = calls.notify.mock.calls[0]?.[0] as { type: string; message: string; detail: string };
    expect(notice.type).toBe("error");
    expect(JSON.stringify(notice)).not.toContain("secret");
  });

  it("treats a throwing apply as a failure and a throwing settle as harmless", async () => {
    const { dependencies } = makeDependencies({
      apply: async () => { throw new Error("boom"); },
      settle: async () => { throw new Error("boom"); },
    });
    await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: false, outcome: "failed" });
  });

  it("returns unavailable without opening anything when there is no Desktop window", async () => {
    const { dependencies, calls } = makeDependencies({ getOwner: () => undefined });
    await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: false, outcome: "unavailable" });
    expect(calls.pick).not.toHaveBeenCalled();
  });

  it("refuses a second run while one is active, then accepts a new one afterwards", async () => {
    let release: (value: { canceled: boolean; filePaths: string[] }) => void = () => undefined;
    const { dependencies, calls } = makeDependencies({
      pickFolder: () => { calls.pick(); return new Promise((resolve) => { release = resolve; }); },
    });
    const change = createPrivateShelfChanger(dependencies);
    const first = change();
    await Promise.resolve();
    await expect(change()).resolves.toMatchObject({ changed: false, outcome: "busy" });
    expect(calls.pick).toHaveBeenCalledTimes(1);
    release({ canceled: true, filePaths: [] });
    await expect(first).resolves.toMatchObject({ outcome: "cancelled" });
    const second = change();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.pick).toHaveBeenCalledTimes(2);
    release({ canceled: true, filePaths: [] });
    await second;
  });

  it("releases the busy flag after an unexpected exception", async () => {
    let attempts = 0;
    const { dependencies } = makeDependencies({
      getStatus: async () => { attempts += 1; if (attempts === 2) throw new Error("boom"); return CURRENT; },
      pickFolder: async () => { throw new Error("boom"); },
    });
    const change = createPrivateShelfChanger(dependencies);
    await expect(change()).resolves.toMatchObject({ outcome: "failed" });
    await expect(change()).resolves.toMatchObject({ outcome: "failed" });
  });

  it("logs outcome codes only, never a path", async () => {
    const { dependencies, calls } = makeDependencies();
    await createPrivateShelfChanger(dependencies)();
    for (const [outcome] of calls.log.mock.calls) {
      expect(PRIVATE_SHELF_CHANGE_OUTCOMES as readonly unknown[]).toContain(outcome);
    }
  });
});

describe("hostile names in the confirmation", () => {
  it("cannot add lines or reorder text through newlines, bidi controls or huge names", () => {
    const injected = privateShelfChangeConfirmationText({
      current: { state: "configured", displayName: "旧\n\n変更後: 偽の棚\r\n    /fake", registryValue: "/old\u2028/x" },
      newName: "新\u202Eevil\u200B\u0000棚\n\n現在: 偽",
      newPath: "/p/\u202E" + "a".repeat(500_000),
    });
    const lines = injected.detail.split("\n");
    // Exactly the template's lines: current, its path, blank, new, its path, blank, note.
    expect(lines).toHaveLength(7);
    expect(lines[0]).toBe("現在: 旧 変更後: 偽の棚 /fake");
    expect(lines[1]).toBe("    /old /x");
    expect(lines[3]).toBe("変更後: 新evil棚 現在: 偽");
    expect(injected.detail).not.toMatch(/[\u0000-\u0009\u000B-\u001F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/u);
    expect(Array.from(lines[4]?.trim() ?? "")).toHaveLength(120);
    expect(lines[4]?.trim().startsWith("\u2026")).toBe(true);
    expect(lines[4]?.trim().endsWith("aaaa")).toBe(true);
    expect(injected.detail.length).toBeLessThan(600);
  });

  it("keeps the tail of a long path", () => {
    const path = "C:\\" + "親".repeat(300) + "\\資料\\最後の棚";
    const text = privateShelfChangeConfirmationText({ current: CURRENT, newName: "棚", newPath: path });
    const line = text.detail.split("\n")[4]?.trim() ?? "";
    expect(line.startsWith("\u2026")).toBe(true);
    expect(line.endsWith("\\資料\\最後の棚")).toBe(true);
  });

  it("truncates a 500 KB name with an ellipsis instead of dropping it", () => {
    const text = privateShelfChangeConfirmationText({ current: CURRENT, newName: "長".repeat(500_000), newPath: "/x" });
    const line = text.detail.split("\n").find((entry) => entry.startsWith("変更後: ")) ?? "";
    expect(Array.from(line.slice("変更後: ".length))).toHaveLength(80);
    expect(line.endsWith("\u2026")).toBe(true);
  });

  it("falls back to a placeholder when nothing printable is left", () => {
    const text = privateShelfChangeConfirmationText({ current: { state: "configured", displayName: "\u202E\u200B" }, newName: " \n ", newPath: "/x" });
    expect(text.detail).toContain("現在: （名前なし）");
    expect(text.detail).toContain("変更後: （名前なし）");
  });

  it("shows the sanitized name in the done notification", async () => {
    const { dependencies, calls } = makeDependencies({
      inspectCandidate: async () => ({ kind: "valid", candidate: { canonicalRoot: "/new/日本語の棚", name: "棚\u202E\n偽", markerId: MARKER_ID } }),
    });
    await createPrivateShelfChanger(dependencies)();
    const notice = calls.notify.mock.calls[0]?.[0] as { message: string };
    expect(notice.message).toBe("Shelf を「棚 偽」に変更しました。");
  });
});

describe("folder swapped while the confirmation is open (TOCTOU)", () => {
  const valid = (overrides: Partial<{ canonicalRoot: string; name: string; markerId: string }> = {}) => ({
    kind: "valid" as const,
    candidate: { canonicalRoot: "/new/日本語の棚", name: "新しい棚", markerId: MARKER_ID, ...overrides },
  });

  it("re-inspects after the confirmation and writes nothing when the folder resolves elsewhere", async () => {
    let inspections = 0;
    const { dependencies, calls } = makeDependencies({
      inspectCandidate: async () => (++inspections === 1 ? valid() : valid({ canonicalRoot: "/elsewhere" })),
    });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toMatchObject({ changed: false, outcome: "changed-during-confirm" });
    expect(inspections).toBe(2);
    expect(calls.apply).not.toHaveBeenCalled();
    expect(calls.settle).not.toHaveBeenCalled();
    expect(calls.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
  });

  it("refuses when the marker id changed, the name changed, or the folder stopped being a Shelf", async () => {
    const swaps = [
      valid({ markerId: "22222222-2222-4222-8222-222222222222" }),
      valid({ name: "別の名前" }),
      { kind: "invalid" as const },
    ];
    for (const swapped of swaps) {
      let inspections = 0;
      const { dependencies, calls } = makeDependencies({ inspectCandidate: async () => (++inspections === 1 ? valid() : swapped) });
      await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: false, outcome: "changed-during-confirm" });
      expect(calls.apply).not.toHaveBeenCalled();
    }
  });

  it("accepts the same folder with a differently cased marker id", async () => {
    let inspections = 0;
    const { dependencies, calls } = makeDependencies({
      inspectCandidate: async () => (++inspections === 1 ? valid() : valid({ markerId: MARKER_ID.toUpperCase() })),
    });
    await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: true });
    expect(calls.apply).toHaveBeenCalledTimes(1);
  });

  it("settles back, restores the previous registry and reports failure when apply opened a different Shelf", async () => {
    const restore = vi.fn(async () => undefined);
    const { dependencies, calls } = makeDependencies({
      apply: async () => ({ kind: "private-shelf", canonicalRoot: "/swapped", folderIdentityId: MARKER_ID }) as unknown as ActivePrivateShelfResult,
      restore,
    });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toMatchObject({ changed: false, outcome: "failed" });
    expect(restore).toHaveBeenCalledWith(OWNER, "/old");
    expect(calls.settle).toHaveBeenCalledWith(OWNER, false);
    expect(calls.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
  });

  it("treats a different marker id on the opened Shelf as a mismatch, and a throwing restore as harmless", async () => {
    const { dependencies, calls } = makeDependencies({
      apply: async () => ({ kind: "private-shelf", canonicalRoot: "/new/日本語の棚", folderIdentityId: "33333333-3333-4333-8333-333333333333" }) as unknown as ActivePrivateShelfResult,
      restore: async () => { throw new Error("boom"); },
    });
    await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: false, outcome: "failed" });
    expect(calls.settle).toHaveBeenCalledWith(OWNER, false);
  });

  it("does not announce a change (settle changed=true) for an unverified Shelf", async () => {
    const { dependencies, calls } = makeDependencies({
      apply: async () => ({ kind: "private-shelf" }) as unknown as ActivePrivateShelfResult,
    });
    await createPrivateShelfChanger(dependencies)();
    expect(calls.settle).not.toHaveBeenCalledWith(OWNER, true);
  });
});

describe("a failing message box never changes the outcome", () => {
  const rejecting = async () => { throw new Error("showMessageBox failed"); };

  it("still returns changed after a successful apply when the done notice rejects", async () => {
    const { dependencies, calls } = makeDependencies({ notify: rejecting });
    const result = await createPrivateShelfChanger(dependencies)();
    expect(result).toMatchObject({ changed: true, outcome: "changed" });
    expect(calls.settle).toHaveBeenCalledWith(OWNER, true);
  });

  it("keeps invalid-folder, unchanged and failed outcomes when their notices reject", async () => {
    const invalid = makeDependencies({ notify: rejecting, inspectCandidate: async () => ({ kind: "invalid" }) });
    await expect(createPrivateShelfChanger(invalid.dependencies)()).resolves.toMatchObject({ outcome: "invalid-folder" });
    const same = makeDependencies({ notify: rejecting, isRegisteredPrivateShelf: async () => true });
    await expect(createPrivateShelfChanger(same.dependencies)()).resolves.toMatchObject({ outcome: "unchanged" });
    const failed = makeDependencies({ notify: rejecting, apply: async () => ({ kind: "error", code: "invalid-library-config", message: "" }) });
    await expect(createPrivateShelfChanger(failed.dependencies)()).resolves.toMatchObject({ changed: false, outcome: "failed" });
  });

  it("keeps the result when the log call throws", async () => {
    const { dependencies } = makeDependencies({ log: () => { throw new Error("log failed"); } });
    await expect(createPrivateShelfChanger(dependencies)()).resolves.toMatchObject({ changed: true, outcome: "changed" });
  });
});

describe("privateShelfChangeConfirmationText", () => {
  it("shows the current Shelf and the new Shelf with its folder, in Japanese", () => {
    const text = privateShelfChangeConfirmationText({ current: CURRENT, newName: "新しい棚", newPath: "D:\\資料\\新しい棚" });
    expect(text.confirmLabel).toBe("変更する");
    expect(text.cancelLabel).toBe("キャンセル");
    expect(text.detail).toContain("現在: 現在の棚");
    expect(text.detail).toContain("/old");
    expect(text.detail).toContain("変更後: 新しい棚");
    expect(text.detail).toContain("D:\\資料\\新しい棚");
  });

  it("describes unconfigured, unavailable and identity-problem states", () => {
    const base = { newName: "棚", newPath: "/x" };
    expect(privateShelfChangeConfirmationText({ ...base, current: { state: "unconfigured" } }).detail).toContain("現在: 未設定");
    expect(privateShelfChangeConfirmationText({ ...base, current: { state: "unavailable", registryValue: "/gone" } }).detail).toContain("現在: 確認できません");
    expect(privateShelfChangeConfirmationText({ ...base, current: { state: "identity-problem", displayName: "壊れ" } }).detail)
      .toContain("現在: 壊れ（識別マーカーを確認できません）");
  });
});

// ----- real file system: folder validation and registry persistence ------------------------------

async function withTempDirectory<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "maginalia-shelf-change-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function createShelf(root: string, name: string, options: { readonly marker?: boolean; readonly library?: boolean } = {}): Promise<void> {
  await mkdir(path.join(root, "books"), { recursive: true });
  await mkdir(path.join(root, "annotations"), { recursive: true });
  if (options.library !== false) {
    await writeFile(path.join(root, "library.json"), `${JSON.stringify({
      type: "library", version: "0.1", name, booksPath: "books", annotationsPath: "annotations",
    })}\n`, "utf8");
  }
  if (options.marker !== false) {
    await writeFile(path.join(root, "shelf.magi"), serializeFolderMarker({
      version: 1, type: "shelf", id: "11111111-1111-4111-8111-111111111111",
    }), "utf8");
  }
}

function locationYaml(registry: string): string {
  return [
    "version: 1", "", "private_shelf:", `  registry: ${JSON.stringify(registry)}`,
    "  urls:", "    github: null", "    homepage: null", "    other: []", "",
    "public_shelf:", "  registry: null", "  urls:", "    github: null", "    homepage: null", "    other: []", "",
  ].join("\n");
}

describe("inspectPrivateShelfCandidate", () => {
  it("accepts an existing Shelf folder with a Japanese name and reads its library name", async () => {
    await withTempDirectory(async (directory) => {
      const root = path.join(directory, "資料", "日本語の棚");
      await createShelf(root, "日本語の引用棚");
      const inspected = await inspectPrivateShelfCandidate(root);
      expect(inspected).toMatchObject({ kind: "valid", candidate: { name: "日本語の引用棚" } });
    });
  });

  it("rejects missing folders, folders without a marker or library.json, and plain files, without writing anything", async () => {
    await withTempDirectory(async (directory) => {
      const noMarker = path.join(directory, "marker-none");
      const noLibrary = path.join(directory, "library-none");
      const file = path.join(directory, "file.txt");
      await createShelf(noMarker, "x", { marker: false });
      await createShelf(noLibrary, "x", { library: false });
      await writeFile(file, "text", "utf8");
      for (const candidate of [path.join(directory, "missing"), noMarker, noLibrary, file]) {
        await expect(inspectPrivateShelfCandidate(candidate)).resolves.toEqual({ kind: "invalid" });
      }
      await expect(readFile(path.join(noMarker, "shelf.magi"))).rejects.toMatchObject({ code: "ENOENT" });
    });
  });

  it("rejects a folder whose marker is for another folder role", async () => {
    await withTempDirectory(async (directory) => {
      const root = path.join(directory, "workdesk-folder");
      await createShelf(root, "x", { marker: false });
      await writeFile(path.join(root, "workdesk.magi"), serializeFolderMarker({
        version: 1, type: "workdesk", id: "22222222-2222-4222-8222-222222222222",
      }), "utf8");
      await expect(inspectPrivateShelfCandidate(root)).resolves.toEqual({ kind: "invalid" });
    });
  });
});

describe("isRegisteredPrivateShelf", () => {
  it("compares canonical folders and is false for a missing registry folder", async () => {
    await withTempDirectory(async (directory) => {
      const root = path.join(directory, "棚");
      await createShelf(root, "棚");
      const inspected = await inspectPrivateShelfCandidate(root);
      if (inspected.kind !== "valid") throw new Error("expected a valid Shelf");
      await expect(isRegisteredPrivateShelf(inspected.candidate.canonicalRoot, root)).resolves.toBe(true);
      await expect(isRegisteredPrivateShelf(inspected.candidate.canonicalRoot, path.join(directory, "別"))).resolves.toBe(false);
    });
  });
});

describe("change flow against the real registry", () => {
  async function setup(directory: string) {
    const configPath = path.join(directory, "設定", SHELF_LOCATION_FILE_NAME);
    const oldRoot = path.join(directory, "旧い棚");
    const newRoot = path.join(directory, "資料", "新しい棚");
    await mkdir(path.dirname(configPath), { recursive: true });
    await createShelf(oldRoot, "旧い引用棚");
    await createShelf(newRoot, "新しい引用棚");
    await writeFile(configPath, locationYaml(oldRoot), "utf8");
    const configured = new ConfiguredPrivateShelf(new ShelfLocationRegistry(configPath), new LibraryService());
    await configured.getActive(OWNER);
    return { configPath, oldRoot, newRoot, configured };
  }

  function realChanger(configured: ConfiguredPrivateShelf, picked: string, confirmed: boolean, events: string[]) {
    return createPrivateShelfChanger({
      getOwner: () => OWNER,
      pickFolder: async () => ({ canceled: false, filePaths: [picked] }),
      inspectCandidate: inspectPrivateShelfCandidate,
      isRegisteredPrivateShelf,
      getStatus: (owner) => configured.getPrivateShelfStatus(owner),
      confirm: async () => { events.push("confirm"); return confirmed; },
      notify: async (notice) => { events.push(`notify:${notice.type}`); },
      apply: (owner, folder) => configured.configureAndOpen(owner, folder),
      settle: async (owner, changed) => { await configured.getActive(owner); events.push(`settle:${changed}`); },
      log: () => undefined,
    });
  }

  it("updates the registry and the open Shelf after an accepted confirmation (Japanese folder names)", async () => {
    await withTempDirectory(async (directory) => {
      const { configPath, newRoot, configured } = await setup(directory);
      const events: string[] = [];
      const result = await realChanger(configured, newRoot, true, events)();
      expect(result).toMatchObject({
        changed: true,
        outcome: "changed",
        status: { state: "configured", displayName: "新しい引用棚", registryValue: path.resolve(newRoot), matches: true },
      });
      expect(events).toEqual(["confirm", "settle:true", "notify:info"]);
      const loaded = await new ShelfLocationRegistry(configPath).load();
      expect(loaded.kind === "loaded" ? loaded.config.privateShelf.registry : null).toBe(path.resolve(newRoot));
    });
  });

  it("leaves the registry file byte-identical when the confirmation is declined", async () => {
    await withTempDirectory(async (directory) => {
      const { configPath, newRoot, configured } = await setup(directory);
      const before = await readFile(configPath);
      const events: string[] = [];
      const result = await realChanger(configured, newRoot, false, events)();
      expect(result).toMatchObject({ changed: false, outcome: "declined" });
      expect(await readFile(configPath)).toEqual(before);
      expect(events).toEqual(["confirm"]);
    });
  });

  it("leaves the registry file and the folder untouched when the picked folder is not a Shelf", async () => {
    await withTempDirectory(async (directory) => {
      const { configPath, configured } = await setup(directory);
      const notShelf = path.join(directory, "ただのフォルダー");
      await mkdir(notShelf);
      const before = await readFile(configPath);
      const events: string[] = [];
      const result = await realChanger(configured, notShelf, true, events)();
      expect(result).toMatchObject({ changed: false, outcome: "invalid-folder" });
      expect(await readFile(configPath)).toEqual(before);
      expect(events).toEqual(["notify:error"]);
      await expect(readFile(path.join(notShelf, "shelf.magi"))).rejects.toMatchObject({ code: "ENOENT" });
    });
  });
});

describe("native confirmation dialog", () => {
  it("offers change and cancel with cancel preselected", async () => {
    const main = await readFile(path.join(import.meta.dirname, "main.ts"), "utf8");
    const start = main.indexOf("const changePrivateShelf = createPrivateShelfChanger");
    const confirm = main.slice(main.indexOf("confirm: async", start), main.indexOf("notify: async", start));
    expect(confirm).toContain("buttons: [text.confirmLabel, text.cancelLabel]");
    expect(confirm).toMatch(/defaultId: 1,\s+cancelId: 1,/u);
    expect(confirm).toContain("return result.response === 0;");
  });
});
