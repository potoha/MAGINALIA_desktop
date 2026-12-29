// 仕様: PRJ-07
import { mkdtemp, mkdir, readdir, realpath, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { DocumentWorkspaceService } from "./document-workspace";
import { mentionsProjectPath } from "./project-service";

async function withRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "maginalia-explorer-move-")));
  try { return await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

async function setup(root: string) {
  await mkdir(path.join(root, "資料", "下書き"), { recursive: true });
  await writeFile(path.join(root, "第1章.md"), "# 1\n");
  await writeFile(path.join(root, "資料", "メモ.md"), "# memo\n");
  await writeFile(path.join(root, "資料", "図.png"), "png");
  const owner = {};
  const workspace = new DocumentWorkspaceService();
  const opened = await workspace.openForOwner(owner, root);
  if (opened.kind !== "opened") throw new Error("open failed");
  const documentId = opened.document.documentId;
  const list = async () => {
    const listed = await workspace.listExplorerForOwner(owner, documentId);
    if (listed.kind !== "listed") throw new Error("list failed");
    return listed.entries;
  };
  const byName = async (relativeName: string) => (await list()).find((entry) => entry.relativeName === relativeName)!;
  return { owner, workspace, documentId, list, byName };
}

describe("Explorer rename and move", () => {
  it("renames a Markdown file and keeps its extension when the user leaves it out", async () => {
    await withRoot(async (root) => {
      const { owner, workspace, documentId, byName } = await setup(root);
      const file = await byName("第1章.md");
      const result = await workspace.moveExplorerEntryForOwner(owner, documentId, file.entryId, null, "序章");
      expect(result).toMatchObject({ kind: "moved", previousRelativeName: "第1章.md", entry: { relativeName: "序章.md", kind: "markdown" } });
      expect(await readdir(root)).toContain("序章.md");
    });
  });

  it("renames a folder, moves a file into a folder, and refuses collisions, bad names and moving a folder into itself", async () => {
    await withRoot(async (root) => {
      const { owner, workspace, documentId, byName } = await setup(root);
      const folder = await byName("資料");
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, folder.entryId, null, "史料"))
        .toMatchObject({ kind: "moved", entry: { relativeName: "史料", kind: "folder" } });
      const moved = await byName("史料/メモ.md");
      expect(moved).toBeDefined();
      const sub = await byName("史料/下書き");
      const chapter = await byName("第1章.md");
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, chapter.entryId, sub.entryId, "第1章.md"))
        .toMatchObject({ kind: "moved", entry: { relativeName: "史料/下書き/第1章.md" } });
      const memo = await byName("史料/メモ.md");
      const image = await byName("史料/図.png");
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, image.entryId, image.parentId, "下書き"))
        .toMatchObject({ kind: "error", code: "entry-exists" });
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, memo.entryId, null, "../外"))
        .toMatchObject({ kind: "error", code: "invalid-entry-name" });
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, memo.entryId, null, ".hidden"))
        .toMatchObject({ kind: "error", code: "invalid-entry-name" });
      const parent = await byName("史料");
      const child = await byName("史料/下書き");
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, parent.entryId, child.entryId, "史料"))
        .toMatchObject({ kind: "error", code: "entry-move-failed" });
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, parent.entryId, null, "projects", ["projects"]))
        .toMatchObject({ kind: "error", code: "invalid-entry-name" });
    });
  });

  it("allows a case-only rename and resolves folders for the Recycle Bin", async () => {
    await withRoot(async (root) => {
      const { owner, workspace, documentId, byName } = await setup(root);
      await writeFile(path.join(root, "note.md"), "x");
      const note = await byName("note.md");
      expect(await workspace.moveExplorerEntryForOwner(owner, documentId, note.entryId, null, "Note.md"))
        .toMatchObject({ kind: "moved", entry: { relativeName: "Note.md" } });
      const folder = await byName("資料");
      expect(await workspace.resolveExplorerEntryPath(owner, documentId, folder.entryId))
        .toMatchObject({ kind: "resolved", canonicalPath: path.join(root, "資料") });
      expect(await workspace.resolveExplorerFilePath(owner, documentId, folder.entryId))
        .toMatchObject({ kind: "error" });
      expect(await workspace.moveExplorerEntryForOwner({}, documentId, folder.entryId, null, "x"))
        .toMatchObject({ kind: "error" });
    });
  });

  it("detects links and Synced Blocks that still name an old path", () => {
    expect(mentionsProjectPath("see [[資料/メモ.md]]", "資料/メモ.md", false)).toBe(true);
    expect(mentionsProjectPath("see [[資料/メモ.md|メモ]]", "資料/メモ.md", false)).toBe(true);
    expect(mentionsProjectPath("see [[資料/メモ.md.bak]]", "資料/メモ.md", false)).toBe(false);
    expect(mentionsProjectPath('<!-- maginalia:synced-block v1 {"target":"資料/メモ.md"} -->', "資料/メモ.md", false)).toBe(true);
    expect(mentionsProjectPath("see [[資料/メモ.md]]", "資料", true)).toBe(true);
    expect(mentionsProjectPath("see [[資料2/メモ.md]]", "資料", true)).toBe(false);
    expect(mentionsProjectPath("see [[a.b.md]]", "a?b.md", false)).toBe(false);
  });
});
