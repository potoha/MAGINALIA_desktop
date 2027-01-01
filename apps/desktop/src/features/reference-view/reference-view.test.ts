import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentWorkspaceService } from "../../document-workspace";
import { MarkdownFileService } from "../../markdown-file-service";
import { MAX_MARKDOWN_BYTES } from "../../markdown-ipc";
import { ProjectAssetService } from "../../project-assets";
import { ProjectService } from "../../project-service";
import { ReferenceViewService, registerReferenceViewMain, type ReferenceViewSources } from "./main/reference-view-main";
import { REFERENCE_VIEW_CHANNELS } from "./shared/ipc-contract";
import { createReferenceViewPreloadApi } from "./shared/preload-api";
import { documentNamed, documentsMatching, isWritingKey } from "./shared/words";

const A = "0b6f3c1e-6a53-4a3f-9d2e-1f1f1f1f1f1f";
const B = "1c7a4d2f-7b64-4b40-8e3f-2e2e2e2e2e2e";
const PNG_A = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from("A")]);
const PNG_B = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from("B")]);

let base: string;
let roots: Record<string, string>;

async function project(name: string, picture: Buffer): Promise<string> {
  const root = path.join(base, name);
  await mkdir(path.join(root, "assets"), { recursive: true });
  await mkdir(path.join(root, "資料"));
  await writeFile(path.join(root, "本文.md"), `# ${name}の本文\n\n![[assets/図.png]]\n\n[[資料/メモ.md]]\n`);
  await writeFile(path.join(root, "資料", "メモ.md"), `${name}のメモ\n`);
  await writeFile(path.join(root, "assets", "図.png"), picture);
  return root;
}

/** Every file with its bytes and times, and every folder. */
async function snapshot(root: string): Promise<unknown> {
  const entries = (await readdir(root, { recursive: true })).sort();
  return Promise.all(entries.map(async (entry) => {
    const info = await stat(path.join(root, entry));
    return info.isDirectory() ? [entry] : [entry, info.mtimeMs, (await readFile(path.join(root, entry))).toString("base64")];
  }));
}

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "maginalia-reference-view-"));
  roots = { [A]: await project("甲", PNG_A), [B]: await project("乙", PNG_B) };
});
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const sources = (): ReferenceViewSources => ({
  registeredProjects: async () => [{ projectIdentityId: A, title: "甲", available: true }, { projectIdentityId: B, title: "乙", available: true }],
  resolveProjectRoot: async (id: string) => roots[id] ?? null
});

/** The window as main has it: 甲 is open with a document session. */
async function windowOnA() {
  const owner = {};
  const workspace = new DocumentWorkspaceService();
  const markdown = new MarkdownFileService();
  const projects = new ProjectService(workspace, markdown, { load: async () => undefined, save: async () => undefined } as never);
  const assets = new ProjectAssetService(workspace);
  const opened = await workspace.openForOwner(owner, roots[A]!);
  if (opened.kind !== "opened") throw new Error("甲 did not open");
  return { owner, workspace, markdown, projects, assets, projectId: opened.document.documentId };
}

// MPV-03, MPV-04
describe("reading a document of another Project (MPV-03, MPV-04)", () => {
  it("answers with that Project's own text, link, synced source and picture", async () => {
    const service = new ReferenceViewService(sources());
    const listed = await service.documents(B);
    if (listed.kind !== "ok") throw new Error("not listed");
    expect(listed.documents.map((entry) => entry.displayName).sort()).toEqual(["本文.md", "資料/メモ.md"]);
    const main = listed.documents.find((entry) => entry.displayName === "本文.md")!;
    expect(await service.read(B, main.fileId)).toMatchObject({ kind: "ok", text: expect.stringContaining("乙の本文") });
    const memo = listed.documents.find((entry) => entry.displayName === "資料/メモ.md");
    expect(await service.link(B, "資料/メモ.md")).toEqual({ kind: "ok", document: memo });
    expect(await service.syncedSource(B, "資料/メモ.md")).toEqual({ kind: "ok", document: memo, text: "乙のメモ\n" });
    expect(await service.asset(B, "assets/図.png")).toMatchObject({ kind: "resolved", dataUrl: `data:image/png;base64,${PNG_B.toString("base64")}` });
  });

  it("leaves the folder byte for byte as it was, and hands out no path of this PC", async () => {
    const before = await snapshot(roots[B]!);
    const service = new ReferenceViewService(sources());
    const listed = await service.documents(B);
    if (listed.kind !== "ok") throw new Error("not listed");
    const answers = [
      await service.projects(), listed,
      ...await Promise.all(listed.documents.map((entry) => service.read(B, entry.fileId))),
      await service.link(B, "資料/メモ.md"), await service.link(B, "無い.md"), await service.link(B, "../甲/本文.md"),
      await service.syncedSource(B, "資料/メモ.md"), await service.asset(B, "assets/図.png"), await service.asset(B, "assets/無い.png"), await service.asset(B, "../甲/assets/図.png")
    ];
    expect(await snapshot(roots[B]!)).toEqual(before);
    expect(JSON.stringify(answers)).not.toContain(base);
    expect(answers.slice(-6)).toMatchObject([{ code: "document-missing" }, { code: "invalid-request" }, { kind: "ok" }, { kind: "resolved" }, { code: "missing" }, { code: "invalid" }]);
  });

  it("says why a document cannot be shown (MPV-06)", async () => {
    const service = new ReferenceViewService(sources());
    const listed = await service.documents(B);
    if (listed.kind !== "ok") throw new Error("not listed");
    const { fileId } = listed.documents.find((entry) => entry.displayName === "本文.md")!;
    await writeFile(path.join(roots[B]!, "本文.md"), "あ".repeat(MAX_MARKDOWN_BYTES / 3 + 1));
    expect(await service.read(B, fileId)).toEqual({ kind: "error", code: "document-too-large" });
    await rm(path.join(roots[B]!, "本文.md"));
    expect(await service.read(B, fileId)).toEqual({ kind: "error", code: "document-missing" });
    delete roots[B];
    expect(await service.read(B, fileId)).toEqual({ kind: "error", code: "project-unavailable" });
    expect(await service.asset(B, "assets/図.png")).toEqual({ kind: "error", code: "project-unavailable" });
  });
});

// MPV-05
describe("the open Project while another one is viewed (MPV-05)", () => {
  it("still saves, imports pictures and lists into its own folder only", async () => {
    const before = await snapshot(roots[B]!);
    const { owner, workspace, markdown, assets, projectId } = await windowOnA();
    const session = await markdown.openForOwner(owner, path.join(roots[A]!, "本文.md"), projectId);
    if (session.kind !== "opened") throw new Error("not opened");
    const service = new ReferenceViewService(sources());
    const listed = await service.documents(B);
    if (listed.kind !== "ok") throw new Error("not listed");
    await service.read(B, listed.documents[0]!.fileId);
    // The same Project may even be the one on screen.
    await service.documents(A);

    expect((await markdown.saveForOwner(owner, { sessionId: session.sessionId, text: "書き足した\n" })).kind).toBe("saved");
    const source = path.join(base, "写真.png");
    await writeFile(source, PNG_A);
    expect(await assets.importDroppedImageForOwner(owner, projectId, source, false)).toMatchObject({ kind: "imported", relativePath: "assets/写真.png" });
    expect((await workspace.refreshForOwner(owner, projectId)).kind).toBe("opened");

    expect(await readFile(path.join(roots[A]!, "本文.md"), "utf8")).toBe("書き足した\n");
    expect(await snapshot(roots[B]!)).toEqual(before);
  });

  it("cannot write to the viewed Project with the IDs the view got", async () => {
    const { owner, workspace, projects, assets, projectId } = await windowOnA();
    const service = new ReferenceViewService(sources());
    const listed = await service.documents(B);
    if (listed.kind !== "ok") throw new Error("not listed");
    const { fileId } = listed.documents[0]!;
    // The ID the viewed Project would have if a window opened it.
    const other = await new DocumentWorkspaceService().openForOwner({}, roots[B]!);
    if (other.kind !== "opened") throw new Error("乙 did not open");
    const viewed = other.document.documentId;
    const before = await snapshot(roots[B]!);
    const source = path.join(base, "写真.png");
    await writeFile(source, PNG_A);

    const refused = { kind: "error", code: "document-not-owned" };
    expect(await assets.importDroppedImageForOwner(owner, viewed, source, false)).toMatchObject({ kind: "error" });
    expect(await workspace.createFolderForOwner(owner, viewed, null, "新しいフォルダ")).toMatchObject(refused);
    expect(await workspace.createManuscriptForOwner(owner, viewed, "新.md", "")).toMatchObject(refused);
    expect(await workspace.moveExplorerEntryForOwner(owner, viewed, fileId, null, "別名.md")).toMatchObject(refused);
    // What the Trash asks for first.
    expect(await workspace.resolveExplorerEntryPath(owner, viewed, fileId)).toMatchObject(refused);
    expect(await projects.createFileForOwner(owner, viewed, "新", "新", "body")).toMatchObject(refused);
    // The document's own ID is not one of the open Project's either.
    expect((await workspace.moveExplorerEntryForOwner(owner, projectId, fileId, null, "別名.md")).kind).toBe("error");
    expect(await snapshot(roots[B]!)).toEqual(before);
  });
});

describe("the channels", () => {
  function handlers(trusted: object, spy = sources()) {
    const table = new Map<string, (event: { sender: object }, ...args: unknown[]) => unknown>();
    registerReferenceViewMain({ ...spy, ipcMain: { handle: (channel, listener) => { table.set(channel, listener); } }, isTrustedSender: (sender) => sender === trusted });
    return table;
  }

  it("only list and read: the preload API reaches exactly the registered channels", async () => {
    const trusted = {};
    const table = handlers(trusted);
    expect([...table.keys()]).toEqual([...REFERENCE_VIEW_CHANNELS]);
    const api = createReferenceViewPreloadApi(async (channel, ...args) => table.get(channel)!({ sender: trusted }, ...args));
    expect(Object.keys(api)).toEqual(["projects", "documents", "read", "link", "syncedSource", "asset"]);
    expect(await api.projects()).toMatchObject({ kind: "ok", projects: [{ title: "甲" }, { title: "乙" }] });
    const listed = await api.documents(B);
    if (listed.kind !== "ok") throw new Error("not listed");
    expect((await api.read(B, listed.documents[0]!.fileId)).kind).toBe("ok");
    expect((await api.link(B, "資料/メモ.md")).kind).toBe("ok");
    expect((await api.syncedSource(B, "資料/メモ.md")).kind).toBe("ok");
    expect((await api.asset(B, "assets/図.png")).kind).toBe("resolved");
  });

  it("refuse another sender and malformed requests before anything is looked up", async () => {
    const trusted = {};
    const resolveProjectRoot = vi.fn(async () => null);
    const registeredProjects = vi.fn(async () => []);
    const table = handlers(trusted, { registeredProjects, resolveProjectRoot });
    const refused = { kind: "error", code: "invalid-request" };
    for (const channel of REFERENCE_VIEW_CHANNELS) {
      expect(await table.get(channel)!({ sender: {} }, { projectIdentityId: B, fileId: B, target: "本文.md" })).toEqual(refused);
      for (const request of [null, "x", { projectIdentityId: "../乙" }, { projectIdentityId: B, extra: 1, more: 2 }]) {
        expect(await table.get(channel)!({ sender: trusted }, request)).toEqual(refused);
      }
    }
    expect(resolveProjectRoot).not.toHaveBeenCalled();
    expect(registeredProjects).not.toHaveBeenCalled();
  });
});

// MPV-02, MPV-06
describe("words of the frame (MPV-02, MPV-06)", () => {
  it("tells typing from scrolling, copying and moving", () => {
    const key = (name: string, chord: Partial<Record<"ctrlKey" | "metaKey" | "altKey", boolean>> = {}) => ({ key: name, ctrlKey: false, metaKey: false, altKey: false, ...chord });
    for (const name of ["a", "あ", "Enter", "Backspace", "Delete", "Process"]) expect(isWritingKey(key(name))).toBe(true);
    for (const name of [" ", "ArrowDown", "PageDown", "Tab", "Escape", "F6"]) expect(isWritingKey(key(name))).toBe(false);
    expect(isWritingKey(key("c", { ctrlKey: true }))).toBe(false);
  });

  it("finds a document by its name in any spelling the index may hold, and narrows by every word", () => {
    const documents = [{ fileId: "1", displayName: "資料/ガイド.md" }, { fileId: "2", displayName: "資料/第１章.md" }];
    expect(documentNamed(documents, "資料\\ガイド.md".normalize("NFD"))?.fileId).toBe("1");
    expect(documentNamed(documents, "ガイド.md")).toBeUndefined();
    expect(documentsMatching(documents, "資料 1章").map((entry) => entry.fileId)).toEqual(["2"]);
    expect(documentsMatching(documents, "")).toHaveLength(2);
  });
});
