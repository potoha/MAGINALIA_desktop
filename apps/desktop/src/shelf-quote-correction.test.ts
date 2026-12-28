import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ leaseLost: false, abandoned: false }));

// Only the OS mutex is replaced (Windows only); the write section and the recovery checks are the real ones.
vi.mock("./shelf-native-mutex.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./shelf-native-mutex.js")>(),
  acquireShelfMutex: async (options: { shelfId: string }) => ({
    shelfId: options.shelfId, name: "test", token: "t", abandoned: state.abandoned, acquiredAt: 0,
    release: () => undefined,
    assertHeld: async () => { if (state.leaseLost) throw new Error("lease lost"); },
    state: () => ({ owned: true, ownerThreadId: 0, currentThreadId: 0 })
  })
}));

import { assessShelfWriteRecoveryState, commitShelfQuoteWithNativeLock } from "./shelf-native-write-lock.js";
import { correctShelfQuote, readCorrectableShelfQuote } from "./shelf-quote-correction";

const created: string[] = [];
afterEach(async () => {
  state.leaseLost = false;
  state.abandoned = false;
  while (created.length > 0) await rm(created.pop()!, { recursive: true, force: true });
});

async function fixture() {
  const base = await mkdtemp(path.join(os.tmpdir(), "maginalia-quote-correction-日本語-"));
  created.push(base);
  const expectedShelfId = randomUUID();
  const shelfRoot = path.join(base, "本棚");
  const coordinationRoot = path.join(base, "coordination");
  for (const directory of [path.join(shelfRoot, "books"), path.join(shelfRoot, "annotations"), coordinationRoot]) await mkdir(directory, { recursive: true });
  await writeFile(path.join(shelfRoot, "shelf.magi"), `version = 1\ntype = shelf\nid = ${expectedShelfId}\n`, "utf8");
  await writeFile(path.join(shelfRoot, "library.json"), `${JSON.stringify({ type: "library", version: "0.1", name: "本棚", booksPath: "books", annotationsPath: "annotations" })}\n`, "utf8");
  return { shelfRoot, expectedShelfId, coordinationRoot };
}

type Target = Awaited<ReturnType<typeof fixture>>;
const collected = (target: Target) => ({
  ...target, requestId: "req-collector-1", quote: "誤った引用", url: "https://example.test/a", getDate: "202612241700", comment: "覚え書き", processLabel: "unit"
});

async function records(target: Target): Promise<{ file: string; value: Record<string, any> }[]> {
  const directory = path.join(target.shelfRoot, "annotations");
  const names = (await readdir(directory)).filter((name) => name.endsWith(".json"));
  return Promise.all(names.map(async (name) => {
    const file = path.join(directory, name);
    return { file, value: JSON.parse(await readFile(file, "utf8")) as Record<string, any> };
  }));
}

async function readShelf(target: Target, id: string) {
  const found = await readCorrectableShelfQuote(target.shelfRoot, id);
  if (found.kind !== "shelf") throw new Error(`expected a Shelf quotation, got ${found.kind}`);
  return found;
}

describe("direct correction of a quotation without a Reviewer record (SHC-07)", () => {
  it("corrects a Collector quotation in place and keeps its receipt valid for a retry and for recovery", async () => {
    const target = await fixture();
    const receipt = await commitShelfQuoteWithNativeLock(collected(target));
    const before = (await records(target))[0]!.value;
    const found = await readShelf(target, receipt.annotationId);
    expect(found.text).toEqual({ quote: "誤った引用", memo: "覚え書き" });
    expect(await correctShelfQuote({ ...target, annotationId: found.annotationId, revision: found.revision, text: { quote: "正しい引用", page: 12, memo: "覚え書き 2" } })).toBe("corrected");
    expect((await records(target))[0]!.value).toEqual({ ...before, quote: "正しい引用", comment: "覚え書き 2", location: { page: 12 } });
    // The Collector resending its original request is still a retry: no second record, no old text.
    expect(await commitShelfQuoteWithNativeLock(collected(target))).toMatchObject({ state: "already-committed", annotationId: receipt.annotationId });
    expect(await records(target)).toHaveLength(1);
    state.abandoned = true;
    expect((await assessShelfWriteRecoveryState(target)).divergedRequestIds).toEqual([]);
    // Page and memo can be taken out again.
    const again = await readShelf(target, receipt.annotationId);
    expect(await correctShelfQuote({ ...target, annotationId: again.annotationId, revision: again.revision, text: { quote: "正しい引用", memo: "" } })).toBe("corrected");
    const last = (await records(target))[0]!.value;
    expect(last).not.toHaveProperty("location");
    expect(last).not.toHaveProperty("comment");
  });

  it("writes nothing when nothing changed, when the record changed meanwhile, or when the lease is lost", async () => {
    const target = await fixture();
    const { annotationId } = await commitShelfQuoteWithNativeLock(collected(target));
    const found = await readShelf(target, annotationId);
    const request = { ...target, annotationId, revision: found.revision, text: { ...found.text, quote: "正しい引用" } };
    expect(await correctShelfQuote({ ...request, text: found.text })).toBe("unchanged");
    state.leaseLost = true;
    await expect(correctShelfQuote(request)).rejects.toThrow("lease lost");
    state.leaseLost = false;
    const [record] = await records(target);
    expect(record!.value.quote).toBe("誤った引用");
    await writeFile(record!.file, `${JSON.stringify({ ...record!.value, quote: "別の窓で直した引用" }, null, 2)}\n`, "utf8");
    expect(await correctShelfQuote(request)).toBe("changed-elsewhere");
    expect((await records(target))[0]!.value.quote).toBe("別の窓で直した引用");
  });

  it("sends a quotation that came through the Reviewer back to the Reviewer", async () => {
    const target = await fixture();
    const { annotationId } = await commitShelfQuoteWithNativeLock(collected(target));
    const [record] = await records(target);
    const reviewerAnnotationId = "123e4567-e89b-42d3-a456-426614174000";
    await writeFile(record!.file, `${JSON.stringify({ ...record!.value, deviceMetadata: { maginaliaReviewer: { version: 2, annotationId: reviewerAnnotationId, digest: "sha256:x" } } }, null, 2)}\n`, "utf8");
    const before = await readFile(record!.file, "utf8");
    for (const id of [annotationId, reviewerAnnotationId]) {
      expect(await readCorrectableShelfQuote(target.shelfRoot, id)).toEqual({ kind: "reviewer", reviewerAnnotationId });
    }
    expect(await correctShelfQuote({ ...target, annotationId, revision: "0".repeat(64), text: { quote: "x", memo: "" } })).toBe("not-correctable");
    expect(await readFile(record!.file, "utf8")).toBe(before);
    expect(await readCorrectableShelfQuote(target.shelfRoot, "ann:01ARZ3NDEKTSV4RRFFQ69G5FAV")).toEqual({ kind: "not-found" });
  });
});
