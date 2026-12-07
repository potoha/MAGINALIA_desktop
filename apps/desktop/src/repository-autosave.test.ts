import { promises as fs } from "node:fs";
import { join } from "node:path";

import git from "isomorphic-git";
import { afterAll, describe, expect, it } from "vitest";

import {
  AUTOSAVE_REF,
  MAIN_REF,
  createAutosaveCheckpoint,
  createHistorySnapshot,
  exportAutosaveCheckpoint,
  gitFs,
  inspectRepository,
  listAutosaveCheckpoints,
  listLocalHistory,
} from "./repository-local-history";
import { TempDirs, makeHistoryRoot, writeFile } from "./sync/sync-fixtures.test-helper";

const temp = new TempDirs();
afterAll(() => temp.cleanup());

async function refOf(root: string, ref: string): Promise<string | null> {
  try { return await git.resolveRef({ fs: gitFs(), dir: root, ref }); } catch { return null; }
}

describe("fine-grained autosave checkpoints (#64 layer 2)", () => {
  it("records only when something changed, on a local-only ref, without moving main, the index or files", async () => {
    const root = await makeHistoryRoot(temp, "project", "卒論");
    const main = await refOf(root, MAIN_REF);
    const index = await fs.readFile(join(root, ".git", "index"));

    expect((await createAutosaveCheckpoint(root)).created).toBe(false);
    expect(await refOf(root, AUTOSAVE_REF)).toBeNull();

    await writeFile(root, "manuscript.md", "# 卒論\n\n第一稿。\n");
    const first = await createAutosaveCheckpoint(root);
    expect(first.created).toBe(true);
    expect((await createAutosaveCheckpoint(root)).created).toBe(false);

    await writeFile(root, "manuscript.md", "# 卒論\n\n第二稿。\n");
    await writeFile(root, "notes/新しいメモ.md", "メモ\n");
    const second = await createAutosaveCheckpoint(root);
    expect(second.created).toBe(true);

    expect(await refOf(root, MAIN_REF)).toBe(main);
    expect(await fs.readFile(join(root, ".git", "index"))).toEqual(index);
    expect(await fs.readFile(join(root, "manuscript.md"), "utf8")).toContain("第二稿");

    const listed = await listAutosaveCheckpoints(root);
    expect(listed.map((e) => e.autosave)).toEqual([true, true, false]);
    expect(listed[0]?.oid).toBe(second.head);
    expect(listed[2]?.oid).toBe(main);

    // The ordinary History keeps working with the extra ref present.
    await inspectRepository(root);
    const snapshot = await createHistorySnapshot(root);
    expect(snapshot.created).toBe(true);
    expect((await listLocalHistory(root)).entries.length).toBe(2);
  });

  it("never captures ignored or excluded files", async () => {
    const root = await makeHistoryRoot(temp, "project", "図版");
    await fs.appendFile(join(root, ".gitignore"), "assets/\n");
    await createHistorySnapshot(root);
    await writeFile(root, "assets/scan.png", Buffer.from([0x89, 0x50]));
    await writeFile(root, "manuscript.md", "# 図版\n\n本文。\n");
    const made = await createAutosaveCheckpoint(root);
    const files = await git.listFiles({ fs: gitFs(), dir: root, ref: made.head });
    expect(files).toContain("manuscript.md");
    expect(files.some((f) => f.startsWith("assets/"))).toBe(false);
  });

  it("exports one checkpoint as plain files into an empty folder only", async () => {
    const root = await makeHistoryRoot(temp, "project", "書き出し");
    await writeFile(root, "manuscript.md", "# 書き出し\n\nその時点の本文。\n");
    const made = await createAutosaveCheckpoint(root);
    await writeFile(root, "manuscript.md", "# 書き出し\n\n今の本文。\n");
    await createAutosaveCheckpoint(root);

    const target = await temp.make("maginalia-export-");
    const result = await exportAutosaveCheckpoint(root, made.head, target);
    expect(result.files).toBeGreaterThan(2);
    expect(await fs.readFile(join(target, "manuscript.md"), "utf8")).toContain("その時点の本文");
    await expect(fs.lstat(join(target, ".git"))).rejects.toThrow();

    await expect(exportAutosaveCheckpoint(root, made.head, target)).rejects.toMatchObject({ code: "target-exists" });
    const other = await temp.make("maginalia-export-");
    await expect(exportAutosaveCheckpoint(root, "0".repeat(40), other)).rejects.toBeTruthy();
    expect(await fs.readdir(other)).toEqual([]);
  });
});
