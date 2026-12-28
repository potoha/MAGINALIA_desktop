import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import type { ModHostSnapshot, ModStatus } from "../../../mod-host";
import { discoverModCandidates } from "../../../mod-host";
import { createModManagerHandlers, createModStateStore, describeInstallConfirmation, registerModManagerMain, type ModManagerUi } from "./mod-manager-main";
import { safePackagePath, stageFolder, stageZip } from "./mod-package";

async function withRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(os.tmpdir(), "maginalia-mod-manager-"));
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const MANIFEST = { id: "dev.example.poetry", name: "詩歌", version: "0.1.0", apiVersion: 1, main: "dist/index.js", permissions: ["export.transform"] };

async function writeModFolder(directory: string, manifest: Record<string, unknown> = MANIFEST): Promise<void> {
  await mkdir(path.join(directory, "dist"), { recursive: true });
  await writeFile(path.join(directory, "maginalia.mod.json"), JSON.stringify(manifest), "utf8");
  await writeFile(path.join(directory, "dist", "index.js"), "export function activate() {}\n", "utf8");
}

/** A host double that reads the real Mods folder and the real state file, without starting workers. */
function fakeHost(userData: string) {
  const modsDirectory = path.join(userData, "mods");
  const state = createModStateStore(userData);
  let snapshot: ModHostSnapshot = { mods: [], contributions: [] };
  const reload = async (): Promise<ModHostSnapshot> => {
    const disabled = await state.readDisabled();
    const candidates = await discoverModCandidates(modsDirectory);
    const mods: ModStatus[] = candidates.map((candidate) => candidate.candidate === undefined
      ? { directoryName: candidate.directoryName, id: null, name: null, version: null, state: "error", error: candidate.error }
      : { directoryName: candidate.directoryName, id: candidate.candidate.manifest.id, name: candidate.candidate.manifest.name, version: candidate.candidate.manifest.version, state: disabled.has(candidate.candidate.manifest.id) ? "disabled" : "active" });
    snapshot = { mods, contributions: [] };
    return snapshot;
  };
  return {
    state,
    host: { modsDirectory, snapshot: () => snapshot, reload, runTransforms: async (_stage: string, input: unknown) => ({ output: input, applied: [], failures: [] }) }
  };
}

function scriptedUi(picked: string | null, answers: { install?: boolean; remove?: boolean } = {}) {
  const trashed: string[] = [];
  const confirmations: unknown[] = [];
  const ui: ModManagerUi = {
    pickPackage: async () => picked,
    confirmInstall: async (_event, confirmation) => { confirmations.push(confirmation); return answers.install ?? true; },
    confirmRemove: async () => answers.remove ?? true,
    trash: async (directory) => { trashed.push(directory); await rm(directory, { recursive: true, force: true }); }
  };
  return { ui, trashed, confirmations };
}

const EVENT = { sender: {} };

describe("MOD package staging", () => {
  it("accepts only safe relative package paths", () => {
    expect(safePackagePath("dist/index.js")).toEqual(["dist", "index.js"]);
    expect(safePackagePath("dist/")).toEqual(["dist"]);
    for (const bad of ["../x", "/etc/passwd", "C:/x", "a\\b", "a//b", "./a", "a/../b", "con.", ""]) expect(safePackagePath(bad), bad).toBeNull();
  });

  it("copies a folder, skips .git and refuses links", async () => {
    await withRoot(async (root) => {
      await writeModFolder(path.join(root, "src"));
      await mkdir(path.join(root, "src", ".git"));
      await writeFile(path.join(root, "src", ".git", "HEAD"), "ref", "utf8");
      const staged = await stageFolder(path.join(root, "src"), path.join(root, "stage"));
      expect(staged).toMatchObject({ kind: "staged", manifest: { id: "dev.example.poetry" }, fileCount: 2 });
      expect((await readdir(path.join(root, "stage"))).sort()).toEqual(["dist", "maginalia.mod.json"]);
      // A junction needs no special privilege on Windows (a plain symlink fails with EPERM there without Developer Mode).
      await symlink(path.join(root, "src", "dist"), path.join(root, "src", "link"), process.platform === "win32" ? "junction" : "dir");
      expect(await stageFolder(path.join(root, "src"), path.join(root, "stage2"))).toMatchObject({ kind: "invalid", message: expect.stringContaining("リンク") });
    });
  });

  it("unpacks a ZIP whose manifest is at the root or inside one folder", async () => {
    await withRoot(async (root) => {
      const files = { "maginalia.mod.json": strToU8(JSON.stringify(MANIFEST)), "dist/index.js": strToU8("export function activate() {}") };
      await writeFile(path.join(root, "flat.zip"), zipSync(files));
      expect(await stageZip(path.join(root, "flat.zip"), path.join(root, "a"))).toMatchObject({ kind: "staged", fileCount: 2 });
      await writeFile(path.join(root, "nested.zip"), zipSync({ "poetry/maginalia.mod.json": files["maginalia.mod.json"], "poetry/dist/index.js": files["dist/index.js"] }));
      expect(await stageZip(path.join(root, "nested.zip"), path.join(root, "b"))).toMatchObject({ kind: "staged" });
      expect(await readFile(path.join(root, "b", "dist", "index.js"), "utf8")).toContain("activate");
    });
  });

  it("refuses ZIP entries that escape, a missing manifest, a missing main and a broken file", async () => {
    await withRoot(async (root) => {
      await writeFile(path.join(root, "slip.zip"), zipSync({ "maginalia.mod.json": strToU8(JSON.stringify(MANIFEST)), "../evil.js": strToU8("x") }));
      expect(await stageZip(path.join(root, "slip.zip"), path.join(root, "a"))).toMatchObject({ kind: "invalid", message: expect.stringContaining("使えないパス") });
      await expect(readdir(path.join(root, "a"))).rejects.toThrow();
      await writeFile(path.join(root, "none.zip"), zipSync({ "readme.txt": strToU8("x") }));
      expect(await stageZip(path.join(root, "none.zip"), path.join(root, "b"))).toMatchObject({ kind: "invalid", message: expect.stringContaining("maginalia.mod.json") });
      await writeFile(path.join(root, "nomain.zip"), zipSync({ "maginalia.mod.json": strToU8(JSON.stringify(MANIFEST)) }));
      expect(await stageZip(path.join(root, "nomain.zip"), path.join(root, "c"))).toMatchObject({ kind: "invalid", message: expect.stringContaining("dist/index.js") });
      await writeFile(path.join(root, "broken.zip"), "not a zip");
      expect(await stageZip(path.join(root, "broken.zip"), path.join(root, "d"))).toMatchObject({ kind: "invalid", message: expect.stringContaining("ZIP を開けません") });
    });
  });

  it("rejects honest declared-size ZIP bombs before decompressing", async () => {
    const patchLocalEntries = (source: Uint8Array, sizes: readonly number[], corruptIndex: number): Uint8Array => {
      const bytes = new Uint8Array(source);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let offset = 0;
      let index = 0;
      while (offset + 30 <= bytes.byteLength && view.getUint32(offset, true) === 0x04034b50) {
        const compressedSize = view.getUint32(offset + 18, true);
        const nameLen = view.getUint16(offset + 26, true);
        const extraLen = view.getUint16(offset + 28, true);
        const dataOffset = offset + 30 + nameLen + extraLen;
        if (index < sizes.length) {
          view.setUint32(offset + 22, sizes[index]!, true);
          // Corrupt compressed bytes on the entry that crosses the limit so any decompression attempt would fail as broken.
          if (index === corruptIndex) {
            for (let i = 0; i < Math.min(compressedSize, 8); i += 1) bytes[dataOffset + i] ^= 0xff;
          }
        }
        offset = dataOffset + compressedSize;
        index += 1;
      }
      return bytes;
    };

    await withRoot(async (root) => {
      const single = zipSync({ "maginalia.mod.json": strToU8(JSON.stringify(MANIFEST)), "dist/index.js": strToU8("x".repeat(256)) }, { level: 9 });
      await writeFile(path.join(root, "single-bomb.zip"), patchLocalEntries(single, [70 * 1024 * 1024], 0));
      expect(await stageZip(path.join(root, "single-bomb.zip"), path.join(root, "a"))).toMatchObject({
        kind: "invalid",
        message: expect.stringContaining("展開すると大きすぎます")
      });

      const pair = zipSync({ "a.bin": strToU8("a".repeat(256)), "b.bin": strToU8("b".repeat(256)) }, { level: 9 });
      await writeFile(path.join(root, "pair-bomb.zip"), patchLocalEntries(pair, [40 * 1024 * 1024, 30 * 1024 * 1024], 1));
      expect(await stageZip(path.join(root, "pair-bomb.zip"), path.join(root, "b"))).toMatchObject({
        kind: "invalid",
        message: expect.stringContaining("展開すると大きすぎます")
      });
    });
  });

  it("rejects spoofed declared-size ZIP bombs partway through streaming", async () => {
    await withRoot(async (root) => {
      const bytes = new Uint8Array(zipSync({ "bomb.bin": new Uint8Array(100 * 1024 * 1024) }, { level: 1 }));
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const compressedSize = view.getUint32(18, true);
      const nameLen = view.getUint16(26, true);
      const extraLen = view.getUint16(28, true);
      const dataOffset = 30 + nameLen + extraLen;
      const dataEnd = dataOffset + compressedSize;
      // Spoof a tiny declared originalSize and corrupt bytes in the final chunk.
      view.setUint32(22, 100, true);
      for (let i = dataEnd - 4096; i < dataEnd - 4088; i += 1) bytes[i] ^= 0xff;
      await writeFile(path.join(root, "spoofed-bomb.zip"), bytes);
      expect(await stageZip(path.join(root, "spoofed-bomb.zip"), path.join(root, "a"))).toMatchObject({
        kind: "invalid",
        message: expect.stringContaining("展開すると大きすぎます")
      });
    });
  });
});

describe("MOD state store", () => {
  it("remembers disabled ids and treats a missing file as all on, a broken file as an error", async () => {
    await withRoot(async (userData) => {
      const state = createModStateStore(userData);
      expect([...(await state.readDisabled())]).toEqual([]);
      await state.setEnabled("dev.example.poetry", false);
      expect([...(await state.readDisabled())]).toEqual(["dev.example.poetry"]);
      expect(JSON.parse(await readFile(state.file, "utf8"))).toEqual({ schemaVersion: 1, disabled: ["dev.example.poetry"] });
      await state.setEnabled("dev.example.poetry", true);
      expect([...(await state.readDisabled())]).toEqual([]);
      await writeFile(state.file, "{ broken", "utf8");
      await expect(state.readDisabled()).rejects.toThrow();
    });
  });

  it("keeps every change when several MODs are switched at the same moment (review M-7)", async () => {
    await withRoot(async (userData) => {
      const state = createModStateStore(userData);
      await Promise.all(["dev.example.a", "dev.example.b", "dev.example.c"].map((id) => state.setEnabled(id, false)));
      expect([...(await state.readDisabled())].sort()).toEqual(["dev.example.a", "dev.example.b", "dev.example.c"]);
    });
  });
});

describe("MOD manager handlers", () => {
  it("installs from a folder after confirmation, then updates the same id by trashing the old version", async () => {
    await withRoot(async (userData) => {
      const source = path.join(userData, "..", `${path.basename(userData)}-src`);
      await writeModFolder(source);
      try {
        const { host, state } = fakeHost(userData);
        await host.reload();
        const first = scriptedUi(source);
        const handlers = createModManagerHandlers({ userDataPath: userData, host, ui: first.ui, state });
        const installed = await handlers.install(EVENT, { source: "folder" });
        expect(installed).toMatchObject({ kind: "done", message: "「詩歌」0.1.0 を導入しました。" });
        expect(first.confirmations).toEqual([{ manifest: expect.objectContaining({ id: "dev.example.poetry" }), replacing: null }]);
        expect(await readdir(path.join(userData, "mods"))).toEqual(["dev.example.poetry"]);

        await writeModFolder(source, { ...MANIFEST, version: "0.2.0" });
        const second = scriptedUi(source);
        const updated = await createModManagerHandlers({ userDataPath: userData, host, ui: second.ui, state }).install(EVENT, { source: "folder" });
        expect(updated).toMatchObject({ kind: "done", message: "「詩歌」0.2.0 を導入しました。" });
        expect(second.confirmations).toEqual([expect.objectContaining({ replacing: "0.1.0" })]);
        // The old version is set aside first and trashed only after the new one is in place (review M-4).
        expect(second.trashed).toEqual([expect.stringMatching(/mod-install-staging[\\/]install-.*-previous$/u)]);
        expect(await readdir(path.join(userData, "mod-install-staging"))).toEqual([]);
        expect(JSON.parse(await readFile(path.join(userData, "mods", "dev.example.poetry", "maginalia.mod.json"), "utf8")).version).toBe("0.2.0");
      } finally {
        await rm(source, { recursive: true, force: true });
      }
    });
  });

  it("puts the old version back when the new one cannot be placed (review M-4)", async () => {
    await withRoot(async (userData) => {
      const source = path.join(userData, "..", `${path.basename(userData)}-src`);
      await writeModFolder(source, { ...MANIFEST, version: "0.2.0" });
      try {
        // The installed version lives in a differently named folder, and a non-empty folder that is not a MOD
        // blocks the new folder name. (A plain file would not do: Windows replaces a file with a renamed folder,
        // so the placement would succeed there.)
        await writeModFolder(path.join(userData, "mods", "poetry-old"));
        await mkdir(path.join(userData, "mods", "dev.example.poetry"), { recursive: true });
        await writeFile(path.join(userData, "mods", "dev.example.poetry", "memo.txt"), "not a MOD", "utf8");
        const { host, state } = fakeHost(userData);
        await host.reload();
        const scripted = scriptedUi(source);
        const result = await createModManagerHandlers({ userDataPath: userData, host, ui: scripted.ui, state }).install(EVENT, { source: "folder" });
        expect(result).toEqual({ kind: "error", message: "MOD を導入できませんでした。Mods フォルダは変わっていません。" });
        expect(scripted.trashed).toEqual([]);
        expect(JSON.parse(await readFile(path.join(userData, "mods", "poetry-old", "maginalia.mod.json"), "utf8")).version).toBe("0.1.0");
        expect(await readdir(path.join(userData, "mod-install-staging"))).toEqual([]);
      } finally {
        await rm(source, { recursive: true, force: true });
      }
    });
  });

  it("writes nothing when the person declines or picks nothing", async () => {
    await withRoot(async (userData) => {
      const source = path.join(userData, "src");
      await writeModFolder(source);
      const { host, state } = fakeHost(userData);
      await host.reload();
      expect(await createModManagerHandlers({ userDataPath: userData, host, ui: scriptedUi(null).ui, state }).install(EVENT, { source: "zip" })).toEqual({ kind: "cancelled" });
      expect(await createModManagerHandlers({ userDataPath: userData, host, ui: scriptedUi(source, { install: false }).ui, state }).install(EVENT, { source: "folder" })).toEqual({ kind: "cancelled" });
      expect(await readdir(path.join(userData, "mods"))).toEqual([]);
    });
  });

  it("turns a MOD off and on, removes it to the trash, and refuses bad requests", async () => {
    await withRoot(async (userData) => {
      await writeModFolder(path.join(userData, "mods", "dev.example.poetry"));
      const { host, state } = fakeHost(userData);
      await host.reload();
      const scripted = scriptedUi(null);
      const handlers = createModManagerHandlers({ userDataPath: userData, host, ui: scripted.ui, state });
      expect(await handlers.setEnabled({ modId: "dev.example.poetry", enabled: false })).toMatchObject({ kind: "done", message: "「詩歌」を無効にしました。", mods: [expect.objectContaining({ state: "disabled" })] });
      expect(await handlers.setEnabled({ modId: "dev.example.poetry", enabled: true })).toMatchObject({ kind: "done", message: "「詩歌」を有効にしました。" });
      expect(await handlers.setEnabled({ modId: "../x", enabled: true })).toMatchObject({ kind: "error" });
      expect(await handlers.setEnabled({ modId: "dev.example.missing", enabled: true })).toMatchObject({ kind: "error", message: "その MOD は見つかりません。" });
      await state.setEnabled("dev.example.poetry", false);
      expect(await handlers.remove(EVENT, { modId: "dev.example.poetry" })).toMatchObject({ kind: "done", message: "「詩歌」をごみ箱へ移しました。", mods: [] });
      expect(scripted.trashed).toEqual([path.join(userData, "mods", "dev.example.poetry")]);
      expect([...(await state.readDisabled())]).toEqual([]);
      expect(await handlers.runTransforms({ stage: "export.nope", input: {} })).toMatchObject({ kind: "error" });
      expect(await handlers.runTransforms({ stage: "export.document", input: { format: "markdown", text: "a" } })).toEqual({ kind: "ok", output: { format: "markdown", text: "a" }, applied: [], failures: [] });
    });
  });

  it("refuses every channel for an untrusted sender", async () => {
    await withRoot(async (userData) => {
      const { host, state } = fakeHost(userData);
      const handlers = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
      registerModManagerMain({ ipcMain: { handle: (channel, listener) => handlers.set(channel, listener), removeHandler: () => undefined }, userDataPath: userData, host, ui: scriptedUi("x").ui, state, isTrustedSender: () => false });
      expect(handlers.size).toBe(5);
      for (const [, handler] of handlers) expect(await handler(EVENT, { source: "folder", modId: "dev.example.poetry", enabled: true })).toMatchObject({ kind: "error" });
    });
  });
});

describe("install confirmation text", () => {
  it("warns that a MOD is a program and lists the declared permissions", () => {
    const text = describeInstallConfirmation({ manifest: { ...MANIFEST, apiVersion: 1, permissions: ["editor.write", "export.transform"], description: "改行を「/」に" }, replacing: null });
    expect(text.message).toBe("MOD を導入しますか？");
    expect(text.detail).toContain("パソコンの中のファイルを読んだり");
    expect(text.detail).toContain("・開いている文書の選択範囲を書き換える");
    expect(text.detail).toContain("説明: 改行を「/」に");
    expect(describeInstallConfirmation({ manifest: { ...MANIFEST, apiVersion: 1, permissions: undefined }, replacing: "0.0.1" }).detail).toContain("なし（コマンドの追加だけ）");
  });
});

describe("MOD hardening regressions", () => {
  it("rejects Windows reserved device names and ASCII control characters in package paths", () => {
    expect(safePackagePath("CON")).toBeNull();
    expect(safePackagePath("sub/NUL.txt")).toBeNull();
    expect(safePackagePath("COM1.js")).toBeNull();
    expect(safePackagePath("bad\u0007name.js")).toBeNull();
    expect(safePackagePath("bad\u001fname.js")).toBeNull();
    expect(safePackagePath("dist/index.js")).toEqual(["dist", "index.js"]);
  });

  it("rejects an oversized manifest and a ZIP whose actual inflated bytes exceed 64 MB", async () => {
    await withRoot(async (root) => {
      const folder = path.join(root, "big-manifest");
      await writeModFolder(folder, { ...MANIFEST, description: "a".repeat(300 * 1024) });
      const bigResult = await stageFolder(folder, path.join(root, "stage-big-manifest"));
      expect(bigResult.kind).toBe("invalid");

      const bombZip = path.join(root, "bomb.zip");
      const bytes = zipSync({
        "maginalia.mod.json": strToU8(JSON.stringify(MANIFEST)),
        "dist/index.js": strToU8("export function activate() {}\n"),
        "payload.bin": new Uint8Array(65 * 1024 * 1024)
      }, { level: 9 });
      await writeFile(bombZip, bytes);
      const bombResult = await stageZip(bombZip, path.join(root, "stage-bomb"));
      expect(bombResult).toMatchObject({ kind: "invalid", message: expect.stringContaining("64 MB") });
    });
  });

  it("stops a running MOD worker before removing or replacing its folder", async () => {
    await withRoot(async (userData) => {
      await writeModFolder(path.join(userData, "mods", "dev.example.poetry"));
      const { host, state } = fakeHost(userData);
      const order: string[] = [];
      const hostWithStop = {
        ...host,
        stopMod: async (modId: string) => { order.push(`stop:${modId}`); }
      };
      await hostWithStop.reload();
      const ui: ModManagerUi = {
        ...scriptedUi(null).ui,
        trash: async () => { order.push("trash"); }
      };
      const handlers = createModManagerHandlers({ userDataPath: userData, host: hostWithStop, ui, state });
      const removed = await handlers.remove(EVENT, { modId: "dev.example.poetry" });
      expect(removed).toMatchObject({ kind: "done" });
      expect(order).toEqual(["stop:dev.example.poetry", "trash"]);
    });
  });
});
