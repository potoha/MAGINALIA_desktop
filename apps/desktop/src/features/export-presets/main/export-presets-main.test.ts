import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_EXPORT_PRESENTATION_SETTINGS } from "../../../export-presentation-settings";
import { EXPORT_PRESETS_LOAD_CHANNEL, EXPORT_PRESETS_SAVE_CHANNEL } from "../shared/ipc-contract";
import { createExportPresetsHandlers, createExportPresetsStore, registerExportPresetsMain } from "./export-presets-main";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "maginalia-export-presets-日本語-"));
  roots.push(root);
  return root;
}

const file = {
  version: 1 as const,
  defaultPresetId: "preset-a",
  presets: [{ id: "preset-a", name: "卒論", settings: DEFAULT_EXPORT_PRESENTATION_SETTINGS }]
};

describe("export presets store (EXP-06, EXP-07)", () => {
  it("saves atomically into the Project's .maginalia folder and reloads it", async () => {
    const root = await project();
    const store = createExportPresetsStore(root);
    expect(await store.load()).toMatchObject({ kind: "ok", file: { presets: [] } });
    expect(await store.save(file)).toEqual({ kind: "saved" });
    expect(await readdir(path.join(root, ".maginalia"))).toEqual(["export-presets.json"]);
    const reloaded = await createExportPresetsStore(root).load();
    expect(reloaded).toMatchObject({ kind: "ok", file: { defaultPresetId: "preset-a", presets: [{ name: "卒論" }] } });
  });

  it("sets a corrupt file aside without deleting it", async () => {
    const root = await project();
    await mkdir(path.join(root, ".maginalia"));
    await writeFile(path.join(root, ".maginalia", "export-presets.json"), "{broken", "utf8");
    const store = createExportPresetsStore(root, () => new Date("2026-12-06T00:00:00Z"));
    expect(await store.load()).toMatchObject({ kind: "ok", notice: "quarantined", file: { presets: [] } });
    const names = await readdir(path.join(root, ".maginalia"));
    expect(names).toEqual(["export-presets.json.corrupt-20261206T000000Z"]);
    expect(await readFile(path.join(root, ".maginalia", names[0]!), "utf8")).toBe("{broken");
  });

  it("never overwrites a file written by a newer build", async () => {
    const root = await project();
    await mkdir(path.join(root, ".maginalia"));
    const target = path.join(root, ".maginalia", "export-presets.json");
    await writeFile(target, JSON.stringify({ version: 9, presets: [] }), "utf8");
    const store = createExportPresetsStore(root);
    expect(await store.load()).toEqual({ kind: "unsupported-version", version: 9 });
    expect(await store.save(file)).toMatchObject({ kind: "error" });
    expect(JSON.parse(await readFile(target, "utf8"))).toEqual({ version: 9, presets: [] });
  });

  it("refuses invalid content", async () => {
    const root = await project();
    expect(await createExportPresetsStore(root).save({ ...file, defaultPresetId: "preset-missing" })).toMatchObject({ kind: "error" });
    expect(await readdir(root)).toEqual([]);
  });
});

describe("export presets IPC handlers", () => {
  it("refuses untrusted senders and malformed requests, and resolves the root itself", async () => {
    const root = await project();
    const sender = {};
    const handlers = createExportPresetsHandlers({
      resolveProjectRoot: async (_owner, projectId) => projectId === "p1" ? { kind: "resolved", canonicalRoot: root } : { kind: "missing" },
      isTrustedSender: (candidate) => candidate === sender
    });
    expect(await handlers.load({ sender: {} }, { projectId: "p1" })).toMatchObject({ kind: "error" });
    expect(await handlers.load({ sender }, { projectId: "" })).toMatchObject({ kind: "error" });
    expect(await handlers.load({ sender }, { projectId: "other" })).toEqual({ kind: "no-project" });
    expect(await handlers.save({ sender }, { projectId: "p1", file })).toEqual({ kind: "saved" });
    expect(await handlers.load({ sender }, { projectId: "p1" })).toMatchObject({ kind: "ok", file: { presets: [{ id: "preset-a" }] } });
  });

  it("is fail-closed without a sender check", async () => {
    const handlers = createExportPresetsHandlers({ resolveProjectRoot: async () => ({ kind: "resolved", canonicalRoot: "/nowhere" }) });
    expect(await handlers.save({ sender: {} }, { projectId: "p1", file })).toMatchObject({ kind: "error" });
  });

  it("registers both channels", () => {
    const channels: string[] = [];
    registerExportPresetsMain({
      ipcMain: { handle: (channel) => { channels.push(channel); }, removeHandler: () => undefined },
      resolveProjectRoot: async () => ({ kind: "missing" })
    });
    expect(channels).toEqual([EXPORT_PRESETS_LOAD_CHANNEL, EXPORT_PRESETS_SAVE_CHANNEL]);
  });
});
