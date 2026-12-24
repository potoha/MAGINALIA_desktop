import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExoStorageHandlers, isExoFileName } from "./exo-storage-main";
import { MAX_EXO_FILE_BYTES } from "../shared/ipc-contract";

let base: string;
let userData: string;
let projects: Record<string, string>;
let current: string | null;
const owner = {};
const event = { sender: owner };

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "exo-storage-")));
  userData = path.join(base, "userData");
  projects = { a: path.join(base, "研究A"), b: path.join(base, "研究B") };
  for (const dir of [userData, ...Object.values(projects)]) await mkdir(dir, { recursive: true });
  current = "a";
});
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const handlers = (trusted = true) => createExoStorageHandlers({
  getUserDataPath: () => userData,
  // Like the real workspace: only the Project open now resolves.
  resolveProjectRoot: async (_owner, id) => (id === current ? { kind: "resolved", canonicalRoot: projects[id]! } : { kind: "error" }),
  isTrustedSender: () => trusted,
  now: () => new Date("2026-12-23T01:02:03.456Z")
});
const project = (projectId: string, name = "layout.json") => ({ exoId: "natural", location: { scope: "project", projectId }, name });
const app = (name = "layout.json") => ({ exoId: "natural", location: { scope: "app" }, name });

describe("exo storage (main)", () => {
  it("decides the folders itself", async () => {
    const h = handlers();
    expect(await h.write(event, { ...project("a"), text: "{\"a\":1}" })).toEqual({ ok: true });
    expect(await h.write(event, { ...app(), text: "{\"b\":2}" })).toEqual({ ok: true });
    expect(await readFile(path.join(projects.a!, ".maginalia", "exo", "natural", "layout.json"), "utf8")).toBe("{\"a\":1}");
    expect(await readFile(path.join(userData, "exo", "natural", "layout.json"), "utf8")).toBe("{\"b\":2}");
    expect(await h.read(event, project("a"))).toEqual({ kind: "ok", text: "{\"a\":1}" });
    expect(await h.read(event, app("default-layout.json"))).toEqual({ kind: "missing" });
  });

  it("refuses paths, odd names, unknown exo ids and untrusted senders", async () => {
    for (const name of ["../x.json", "a/b.json", "a\\b.json", ".hidden.json", "..json", "x.txt", "Layout.json", "con.json", `${"a".repeat(65)}.json`, "a.b.json", "x.json\0"]) {
      expect(isExoFileName(name), name).toBe(false);
      expect(await handlers().write(event, { ...app(name), text: "x" })).toEqual({ ok: false });
    }
    expect(await handlers().write(event, { ...app(), exoId: "../natural", text: "x" })).toEqual({ ok: false });
    expect(await handlers(false).write(event, { ...app(), text: "x" })).toEqual({ ok: false });
    expect((await handlers(false).read(event, app())).kind).toBe("error");
    expect(await handlers().write(event, { ...app(), text: "x".repeat(MAX_EXO_FILE_BYTES + 1) })).toEqual({ ok: false });
    expect(await readdir(userData)).toEqual([]);
  });

  it("writes a late save into the Project it was made for, and never into an unknown one", async () => {
    const h = handlers();
    expect((await h.read(event, project("a"))).kind).toBe("missing");
    current = "b";
    expect(await h.write(event, { ...project("a"), text: "late" })).toEqual({ ok: true });
    expect(await readFile(path.join(projects.a!, ".maginalia", "exo", "natural", "layout.json"), "utf8")).toBe("late");
    expect((await h.read(event, project("b"))).kind).toBe("missing");
    expect((await h.read(event, project("zzz"))).kind).toBe("no-project");
    // Another window never learned Project a.
    expect(await h.write({ sender: {} }, { ...project("a"), text: "other" })).toEqual({ ok: false });
  });

  it("keeps a broken file under a new name", async () => {
    const h = handlers();
    await h.write(event, { ...project("a"), text: "{" });
    expect(await h.quarantine(event, project("a"))).toEqual({ ok: true });
    const folder = path.join(projects.a!, ".maginalia", "exo", "natural");
    expect(await readdir(folder)).toEqual(["layout.broken-20261223T010203Z.json"]);
    expect(await h.quarantine(event, project("a"))).toEqual({ ok: false });
  });

  it("exports to and imports from the file the person picks, and says nothing about where", async () => {
    const picked = path.join(base, "配置.maginalia-layout.json");
    const seen: unknown[] = [];
    let canceled = false;
    const make = (trusted = true) => createExoStorageHandlers({
      getUserDataPath: () => userData,
      resolveProjectRoot: async () => ({ kind: "error" }),
      isTrustedSender: () => trusted,
      electron: {
        BrowserWindow: { fromWebContents: () => null },
        dialog: {
          showSaveDialog: async (settings: unknown) => { seen.push(settings); return { canceled, filePath: canceled ? "" : picked }; },
          showOpenDialog: async () => ({ canceled, filePaths: canceled ? [] : [picked] })
        }
      }
    });
    const request = { title: "書き出す", extension: "maginalia-layout.json" };
    expect(await make().exportFile(event, { ...request, fileName: "../夜:朝", text: "{}" })).toBe("saved");
    expect(seen).toMatchObject([{ defaultPath: "_夜_朝.maginalia-layout.json" }]);
    expect(await make().importFile(event, request)).toEqual({ kind: "ok", text: "{}" });
    await writeFile(picked, "x".repeat(MAX_EXO_FILE_BYTES + 1));
    expect((await make().importFile(event, request)).kind).toBe("error");
    expect(await make().exportFile(event, { ...request, extension: "exe", fileName: "x", text: "" })).toBe("failed");
    expect(await make(false).exportFile(event, { ...request, fileName: "x", text: "" })).toBe("failed");
    expect((await make(false).importFile(event, request)).kind).toBe("error");
    canceled = true;
    expect(await make().exportFile(event, { ...request, fileName: "x", text: "" })).toBe("cancelled");
    expect(await make().importFile(event, request)).toEqual({ kind: "cancelled" });
  });

  it("does not follow a linked metadata folder", async () => {
    const outside = path.join(base, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "keep.txt"), "keep");
    await symlink(outside, path.join(projects.a!, ".maginalia"), process.platform === "win32" ? "junction" : "dir");
    expect(await handlers().write(event, { ...project("a"), text: "x" })).toEqual({ ok: false });
    expect((await handlers().read(event, project("a"))).kind).toBe("error");
    expect(await readdir(outside)).toEqual(["keep.txt"]);
  });
});
