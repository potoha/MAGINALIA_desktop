import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyedSerialQueue, fileQueueKey, renameWithRetry, writeFileAtomic, writeFileExclusive } from "./atomic-file";

let base = "";
beforeEach(async () => { base = await mkdtemp(path.join(os.tmpdir(), "maginalia-atomic-")); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

describe("writeFileAtomic", () => {
  it("writes text and bytes and leaves no temporary file", async () => {
    const target = path.join(base, "nested", "a.json");
    await writeFileAtomic(target, "one");
    await writeFileAtomic(target, Buffer.from("two", "utf8"));
    expect(await readFile(target, "utf8")).toBe("two");
    expect(await readdir(path.dirname(target))).toEqual(["a.json"]);
  });

  it("parallel writers never share a temporary file; one complete version wins", async () => {
    const target = path.join(base, "state.json");
    const values = Array.from({ length: 20 }, (_, index) => JSON.stringify({ index, pad: "x".repeat(10_000) }));
    await Promise.all(values.map((value) => writeFileAtomic(target, value)));
    expect(values).toContain(await readFile(target, "utf8"));
    expect(await readdir(base)).toEqual(["state.json"]);
  });
});

describe("writeFileExclusive", () => {
  it("creates once and leaves an existing file unchanged", async () => {
    const target = path.join(base, "only-once.md");
    expect(await writeFileExclusive(target, "first")).toBe("created");
    expect(await writeFileExclusive(target, "second")).toBe("exists");
    expect(await readFile(target, "utf8")).toBe("first");
    expect(await readdir(base)).toEqual(["only-once.md"]);
  });
});

describe("renameWithRetry and fileQueueKey", () => {
  it("renames cleanly and normalizes relative path keys", async () => {
    const from = path.join(base, "from.txt");
    const to = path.join(base, "to.txt");
    await writeFileAtomic(from, "hello");
    await renameWithRetry(from, to);
    expect(await readFile(to, "utf8")).toBe("hello");
    expect(fileQueueKey(path.join(base, "sub", "..", "to.txt"))).toBe(fileQueueKey(to));
  });
});

describe("KeyedSerialQueue", () => {
  it("runs tasks for one key in order and keeps going after a failure", async () => {
    const queue = new KeyedSerialQueue();
    const order: string[] = [];
    const slow = queue.run("k", async () => { await new Promise((resolve) => setTimeout(resolve, 20)); order.push("a"); });
    const failing = queue.run("k", async () => { order.push("b"); throw new Error("x"); });
    const last = queue.run("k", async () => { order.push("c"); return 3; });
    await slow;
    await expect(failing).rejects.toThrow("x");
    expect(await last).toBe(3);
    expect(order).toEqual(["a", "b", "c"]);
  });
});
