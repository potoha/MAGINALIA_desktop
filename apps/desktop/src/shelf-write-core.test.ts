import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { replaceShelfFileIfUnchanged } from "./shelf-write-core.js";

let directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })));
  directories = [];
});

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

async function setup(content: string) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "maginalia-replace-日本語-"));
  directories.push(directory);
  const target = path.join(directory, "record.json");
  await writeFile(target, content, "utf8");
  return { directory, target };
}

describe("replaceShelfFileIfUnchanged (REV-48, REV-58)", () => {
  it("replaces only while the bytes still match the expected hash", async () => {
    const { directory, target } = await setup("old");
    expect(await replaceShelfFileIfUnchanged(target, sha("old"), Buffer.from("new"))).toBe("replaced");
    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(directory)).toEqual(["record.json"]);
  });

  it("reports a hash mismatch as a conflict and leaves the file and directory untouched", async () => {
    const { directory, target } = await setup("edited by the user");
    expect(await replaceShelfFileIfUnchanged(target, sha("old"), Buffer.from("new"))).toBe("conflict");
    expect(await readFile(target, "utf8")).toBe("edited by the user");
    expect(await readdir(directory)).toEqual(["record.json"]);
  });

  it("is idempotent when the file already holds the new contents", async () => {
    const { directory, target } = await setup("new");
    expect(await replaceShelfFileIfUnchanged(target, sha("old"), Buffer.from("new"))).toBe("same");
    expect(await readdir(directory)).toEqual(["record.json"]);
  });

  it("reports a missing file as a conflict", async () => {
    const { directory, target } = await setup("old");
    await rm(target);
    expect(await replaceShelfFileIfUnchanged(target, sha("old"), Buffer.from("new"))).toBe("conflict");
    expect(await readdir(directory)).toEqual([]);
  });

  it("turns a refused rename into a conflict and leaves no temporary file", async () => {
    const { directory, target } = await setup("old");
    await chmod(target, 0o444); // On Windows a read-only target makes the rename fail with EPERM.
    try {
      const state = await replaceShelfFileIfUnchanged(target, sha("old"), Buffer.from("new"));
      if (process.platform === "win32") {
        expect(state).toBe("conflict");
        expect(await readFile(target, "utf8")).toBe("old");
      }
      expect((await readdir(directory)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      await chmod(target, 0o644).catch(() => undefined);
    }
  });
});
