/**
 * REV-48..51 under the native-coordination branch of the Reviewer materializer.
 *
 * The native mutex addon is not available in unit tests, so `withNativeShelfWriteSection` is replaced by
 * a section that still resolves the real layout (marker identity, journals, receipt checks); only the
 * OS mutex is faked. Real two-process exclusion and the real mutex are NOT VERIFIED here.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commitShelfQuote, resolveShelfWriteLayout } from "./shelf-write-coordination.js";

const state = vi.hoisted(() => ({ leaseLost: false, interrupted: [] as string[] }));

vi.mock("./shelf-native-write-lock.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shelf-native-write-lock.js")>();
  const coordination = await import("./shelf-write-coordination.js");
  return {
    ...actual,
    withNativeShelfWriteSection: async (
      request: { shelfRoot: string; expectedShelfId: string; coordinationRoot: string },
      _ids: readonly string[],
      _options: unknown,
      work: (section: unknown) => Promise<unknown>
    ) => work({
      layout: await coordination.resolveShelfWriteLayout(request),
      ...(state.interrupted.length === 0 ? {} : { recoveryAssessment: { interruptedRequestIds: state.interrupted } }),
      lease: {
        assertHeld: async () => {
          if (state.leaseLost) throw new Error("lease lost");
        }
      }
    })
  };
});

import { assessShelfWriteRecoveryState } from "./shelf-native-write-lock.js";
import { materializeReviewerRecords } from "./reviewer-shelf-materializer";

const ISBN = "9780306406157";
const PACKAGE_A = "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const PACKAGE_B = "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAW";
const ID_1 = "123e4567-e89b-42d3-a456-426614174000";
const ID_2 = "123e4567-e89b-42d3-a456-426614174001";
const LOOKUP = async () => ({ status: "not-found" });
let bases: string[] = [];

afterEach(async () => {
  state.leaseLost = false;
  state.interrupted = [];
  await Promise.all(bases.map((base) => rm(base, { recursive: true, force: true })));
  bases = [];
});

interface Fixture {
  readonly root: string;
  readonly shelfId: string;
  readonly coordinationRoot: string;
  readonly coordination: { readonly expectedShelfId: string; readonly coordinationRoot: string };
}

async function fixture(): Promise<Fixture> {
  const base = await mkdtemp(path.join(os.tmpdir(), "maginalia-supplement-native-日本語-"));
  bases.push(base);
  const shelfId = randomUUID();
  const root = path.join(base, "本棚");
  const coordinationRoot = path.join(base, "coordination");
  await mkdir(path.join(root, "books"), { recursive: true });
  await mkdir(path.join(root, "annotations"), { recursive: true });
  await mkdir(coordinationRoot, { recursive: true });
  await writeFile(path.join(root, "shelf.magi"), `version = 1\ntype = shelf\nid = ${shelfId}\n`, "utf8");
  await writeFile(path.join(root, "library.json"), JSON.stringify({
    type: "library", version: "0.1", name: "私有棚", booksPath: "books", annotationsPath: "annotations"
  }), "utf8");
  return { root, shelfId, coordinationRoot, coordination: { expectedShelfId: shelfId, coordinationRoot } };
}

function derived(id: string, packageId: string, quote: string) {
  return {
    annotationId: id,
    reviewState: "APPROVED" as const,
    packageId,
    sourceKind: "book" as const,
    getDate: "202608270000",
    isbn13: ISBN,
    title: "日本語の書名",
    authors: ["著者名"],
    quote,
    pageLabel: "12",
    comment: "コメント",
    provenanceDerived: true as boolean | undefined,
    provenanceSupplemented: undefined as boolean | undefined
  };
}

function supplemented(record: ReturnType<typeof derived>, sourceKind: "book" | "selfpublish", getDate: string) {
  return {
    ...record, sourceKind, getDate, provenanceDerived: undefined, provenanceSupplemented: true as boolean | undefined,
    derivedSourceKind: record.sourceKind, derivedGetDate: record.getDate
  };
}

async function readDir(directory: string): Promise<Record<string, string>> {
  return Object.fromEntries(await Promise.all((await readdir(directory)).filter((name) => name.endsWith(".json")).map(
    async (name) => [name, await readFile(path.join(directory, name), "utf8")] as const
  )));
}

async function snapshot(root: string) {
  return { books: await readDir(path.join(root, "books")), annotations: await readDir(path.join(root, "annotations")) };
}

const parsed = (files: Record<string, string>): Record<string, any>[] =>
  Object.values(files).map((text) => JSON.parse(text) as Record<string, any>);

async function journalFile(f: Fixture): Promise<{ file: string; record: Record<string, any> }> {
  const layout = await resolveShelfWriteLayout({ shelfRoot: f.root, ...f.coordination });
  const directory = path.join(layout.coordinationDirectory, "requests");
  const name = (await readdir(directory)).find((entry) => entry.startsWith("reviewer-") && entry.endsWith(".json"))!;
  const file = path.join(directory, name);
  return { file, record: JSON.parse(await readFile(file, "utf8")) as Record<string, any> };
}

async function setJournalDigest(f: Fixture, digest: string): Promise<void> {
  const { file, record } = await journalFile(f);
  await writeFile(file, `${JSON.stringify({ ...record, annotationDigest: digest }, null, 2)}
`, "utf8");
}

const digestOf = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

describe("provenance supplement under native write coordination", () => {
  it("rewrites its own Book and every sibling, keeps the receipt checks green, and re-supplements", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    const two = derived(ID_2, PACKAGE_A, "引用二");
    expect(await materializeReviewerRecords(f.root, [one, two], LOOKUP, f.coordination))
      .toMatchObject({ materialized: 2, conflicts: 0 });
    const targets = [supplemented(one, "selfpublish", "202603040000"), supplemented(two, "selfpublish", "202603040000")];
    expect(await materializeReviewerRecords(f.root, targets, LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 2, conflicts: 0, supplementConflicts: 0 });
    const after = await snapshot(f.root);
    expect(parsed(after.books)).toHaveLength(1);
    expect(parsed(after.books)[0]).toMatchObject({ source: { kind: "selfpublish" }, get: { date: "202603040000" } });
    for (const annotation of parsed(after.annotations)) {
      expect(annotation).toMatchObject({
        source: { kind: "selfpublish" }, get: { date: "202603040000" },
        deviceMetadata: { maginaliaReviewer: { provenance: "supplemented" } }
      });
    }
    // Recovery verification (what an abandoned lease triggers) still accepts every committed receipt.
    const assessment = await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination });
    expect(assessment.interruptedRequestIds).toEqual([]);
    // The next sync is a no-op and does not trip over the stale journal.
    expect(await materializeReviewerRecords(f.root, targets, LOOKUP, f.coordination))
      .toMatchObject({ unchanged: 2, supplemented: 0, conflicts: 0 });
    expect(await snapshot(f.root)).toEqual(after);
    // Corrected again.
    const again = [supplemented(one, "book", "202608270000"), supplemented(two, "book", "202608270000")];
    expect(await materializeReviewerRecords(f.root, again, LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 2, conflicts: 0 });
    expect(parsed((await snapshot(f.root)).books)[0]).toMatchObject({ source: { kind: "book" }, get: { date: "202608270000" } });
    await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
  });

  it("does not rewrite a Book that the original write reused (REV-49)", async () => {
    const f = await fixture();
    const first = { ...derived(ID_1, PACKAGE_A, "既存の引用"), provenanceDerived: undefined };
    const reusing = derived(ID_2, PACKAGE_B, "再利用する引用");
    await materializeReviewerRecords(f.root, [first, reusing], LOOKUP, f.coordination);
    const before = await snapshot(f.root);
    expect(parsed(before.books)).toHaveLength(1);
    expect(await materializeReviewerRecords(f.root, [first, supplemented(reusing, "selfpublish", "202603040000")], LOOKUP, f.coordination))
      .toMatchObject({ conflicts: 1, supplementConflicts: 1, supplemented: 0 });
    expect(await snapshot(f.root)).toEqual(before);
    expect(await materializeReviewerRecords(f.root, [first, supplemented(reusing, "book", "202603040000")], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 1, conflicts: 0 });
    expect((await snapshot(f.root)).books).toEqual(before.books);
  });

  it("leaves the Book alone when a sibling cannot be updated in the same sync (REV-49)", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    const two = derived(ID_2, PACKAGE_A, "引用二");
    await materializeReviewerRecords(f.root, [one, two], LOOKUP, f.coordination);
    const before = await snapshot(f.root);
    // The sibling is not part of this batch (for instance, no longer approved).
    expect(await materializeReviewerRecords(f.root, [supplemented(one, "selfpublish", "202603040000")], LOOKUP, f.coordination))
      .toMatchObject({ supplementConflicts: 1, supplemented: 0 });
    expect(await snapshot(f.root)).toEqual(before);
    // A sibling whose content changed in the sidecar blocks the Book as well.
    const changed = supplemented({ ...two, comment: "変わったコメント" }, "selfpublish", "202603040000");
    expect(await materializeReviewerRecords(f.root, [supplemented(one, "selfpublish", "202603040000"), changed], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 0, supplementConflicts: 1, conflicts: 2 });
    expect(await snapshot(f.root)).toEqual(before);
  });

  it("leaves the Book alone when the Shelf scan is incomplete or the Book was edited", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const target = supplemented(one, "selfpublish", "202603040000");
    await writeFile(path.join(f.root, "annotations", "broken.json"), "{ not json", "utf8");
    const before = await snapshot(f.root);
    expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
      .toMatchObject({ supplementConflicts: 1, supplemented: 0 });
    expect(await snapshot(f.root)).toEqual(before);
    await rm(path.join(f.root, "annotations", "broken.json"));
    // The user changed the Book's date by hand.
    const bookName = Object.keys(before.books)[0]!;
    const edited = { ...(JSON.parse(before.books[bookName]!) as Record<string, any>), get: { date: "202001010000" } };
    await writeFile(path.join(f.root, "books", bookName), `${JSON.stringify(edited, null, 2)}\n`, "utf8");
    const editedSnapshot = await snapshot(f.root);
    expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
      .toMatchObject({ supplementConflicts: 1, supplemented: 0 });
    expect(await snapshot(f.root)).toEqual(editedSnapshot);
  });

  it("applies a supplement to an annotation the user edited since the original commit", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const { annotations } = await snapshot(f.root);
    const name = Object.keys(annotations)[0]!;
    const edited = { ...(JSON.parse(annotations[name]!) as Record<string, any>), privateMemo: "利用者が直したメモ" };
    await writeFile(path.join(f.root, "annotations", name), `${JSON.stringify(edited, null, 2)}
`, "utf8");
    const target = supplemented(one, "selfpublish", "202603040000");
    expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 1, conflicts: 0 });
    const after = await snapshot(f.root);
    expect(parsed(after.annotations)[0]).toMatchObject({ privateMemo: "利用者が直したメモ", get: { date: "202603040000" } });
    expect((await journalFile(f)).record.annotationDigest).toBe(digestOf(after.annotations[name]!));
    expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination)).toMatchObject({ unchanged: 1, conflicts: 0 });
  });

  it("finishes after the journal alone was repointed (same and different supplement)", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const initial = await snapshot(f.root);
    const original = (await journalFile(f)).record.annotationDigest as string;
    // Crash state: journal at some other (new) digest, annotation and Book still the old ones.
    await setJournalDigest(f, digestOf("crashed attempt"));
    const same = supplemented(one, "selfpublish", "202603040000");
    expect(await materializeReviewerRecords(f.root, [same], LOOKUP, f.coordination)).toMatchObject({ supplemented: 1, conflicts: 0 });
    const done = await snapshot(f.root);
    expect((await journalFile(f)).record.annotationDigest).toBe(digestOf(Object.values(done.annotations)[0]!));
    await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
    // Same crash state, but a different supplement arrives.
    for (const [name, text] of Object.entries(initial.annotations)) await writeFile(path.join(f.root, "annotations", name), text, "utf8");
    for (const [name, text] of Object.entries(initial.books)) await writeFile(path.join(f.root, "books", name), text, "utf8");
    await setJournalDigest(f, digestOf("crashed attempt"));
    expect(await materializeReviewerRecords(f.root, [supplemented(one, "book", "202501020000")], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 1, conflicts: 0 });
    expect(parsed((await snapshot(f.root)).annotations)[0]).toMatchObject({ get: { date: "202501020000" } });
    expect(original).toMatch(/^sha256:/u);
  });

  // A read-only target makes rename fail with EPERM on Windows only.
  it.skipIf(process.platform !== "win32")("restores the journal digest when the annotation replace is refused, then converges", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const before = await snapshot(f.root);
    const journalBefore = (await journalFile(f)).record.annotationDigest;
    const name = Object.keys(before.annotations)[0]!;
    const target = path.join(f.root, "annotations", name);
    await chmod(target, 0o444);
    const goal = supplemented(one, "selfpublish", "202603040000");
    try {
      expect(await materializeReviewerRecords(f.root, [goal], LOOKUP, f.coordination))
        .toMatchObject({ supplemented: 0, conflicts: 1 });
      // The Book was already written; the annotation and the journal are back at their original values.
      const refused = await snapshot(f.root);
      expect(parsed(refused.books)[0]).toMatchObject({ source: { kind: "selfpublish" }, get: { date: "202603040000" } });
      expect(refused.annotations).toEqual(before.annotations);
      expect((await journalFile(f)).record.annotationDigest).toBe(journalBefore);
    } finally {
      await chmod(target, 0o644);
    }
    // Once the file is writable again the next sync finishes: Book, annotation and journal agree (REV-51).
    expect(await materializeReviewerRecords(f.root, [goal], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 1, conflicts: 0 });
    const done = await snapshot(f.root);
    expect(parsed(done.annotations)[0]).toMatchObject({ source: { kind: "selfpublish" }, get: { date: "202603040000" } });
    expect((await journalFile(f)).record.annotationDigest).toBe(digestOf(done.annotations[name]!));
    await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
  });

  it("does not rewrite an annotation whose journal is missing under native coordination", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const before = await snapshot(f.root);
    await rm((await journalFile(f)).file);
    expect(await materializeReviewerRecords(f.root, [supplemented(one, "selfpublish", "202603040000")], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 0, conflicts: 1 });
    expect(await snapshot(f.root)).toEqual(before);
  });

  it("reports a supplement-conflict for a provisional record without valueDigest", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const { annotations } = await snapshot(f.root);
    const name = Object.keys(annotations)[0]!;
    const legacy = JSON.parse(annotations[name]!) as Record<string, any>;
    delete legacy.deviceMetadata.maginaliaReviewer.valueDigest;
    await writeFile(path.join(f.root, "annotations", name), `${JSON.stringify(legacy, null, 2)}
`, "utf8");
    const before = await snapshot(f.root);
    expect(await materializeReviewerRecords(f.root, [supplemented(one, "selfpublish", "202603040000")], LOOKUP, f.coordination))
      .toMatchObject({ supplementConflicts: 1, conflicts: 1, supplemented: 0 });
    expect(await snapshot(f.root)).toEqual(before);
  });

  it("completes an interrupted provisional write from the derived values, then applies the supplement next sync", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const initial = await snapshot(f.root);
    // Simulate a crash before the commit point: staged journal, no annotation file.
    const { file, record } = await journalFile(f);
    const { committedAt: _committedAt, ...staged } = record;
    await writeFile(file, `${JSON.stringify({ ...staged, state: "staged" }, null, 2)}
`, "utf8");
    const annotationName = Object.keys(initial.annotations)[0]!;
    await rm(path.join(f.root, "annotations", annotationName));
    state.interrupted = [record.requestId as string];
    // The supplement was saved after the interruption: the sidecar reports it with the derived values.
    const target = supplemented(one, "selfpublish", "202603040000");
    const recovered = await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination);
    expect(recovered).toMatchObject({ conflicts: 0, supplemented: 0 });
    state.interrupted = [];
    const afterRecovery = await snapshot(f.root);
    expect(parsed(afterRecovery.annotations)).toHaveLength(1);
    expect(parsed(afterRecovery.annotations)[0]).toMatchObject({
      source: { kind: "book" }, get: { date: "202608270000" },
      deviceMetadata: { maginaliaReviewer: { provenance: "derived" } }
    });
    expect((await journalFile(f)).record.state).toBe("committed");
    await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
    // Next sync applies the supplement.
    expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 1, conflicts: 0 });
    const done = await snapshot(f.root);
    expect(parsed(done.annotations)[0]).toMatchObject({
      source: { kind: "selfpublish" }, get: { date: "202603040000" },
      deviceMetadata: { maginaliaReviewer: { provenance: "supplemented" } }
    });
    expect(parsed(done.books)[0]).toMatchObject({ source: { kind: "selfpublish" } });
    await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
  });

  it("completes a recovery that was begun with the supplemented values", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    const target = supplemented(one, "selfpublish", "202603040000");
    await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination);
    const initial = await snapshot(f.root);
    const { file, record } = await journalFile(f);
    const { committedAt: _committedAt, ...staged } = record;
    await writeFile(file, `${JSON.stringify({ ...staged, state: "staged" }, null, 2)}
`, "utf8");
    await rm(path.join(f.root, "annotations", Object.keys(initial.annotations)[0]!));
    state.interrupted = [record.requestId as string];
    expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination)).toMatchObject({ conflicts: 0 });
    state.interrupted = [];
    expect(parsed((await snapshot(f.root)).annotations)[0]).toMatchObject({
      source: { kind: "selfpublish" }, deviceMetadata: { maginaliaReviewer: { provenance: "supplemented" } }
    });
    await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
  });

  describe("crash between the journal repoint and the annotation replace", () => {
    async function crashed() {
      const f = await fixture();
      const one = derived(ID_1, PACKAGE_A, "引用一");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      const initial = await snapshot(f.root);
      const target = supplemented(one, "selfpublish", "202603040000");
      await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination);
      const done = await snapshot(f.root);
      // The journal was repointed (and the Book written) but the annotation file was never replaced.
      const name = Object.keys(initial.annotations)[0]!;
      await writeFile(path.join(f.root, "annotations", name), initial.annotations[name]!, "utf8");
      return { f, one, target, initial, done, name };
    }

    it("accepts the previous digest, reports the divergence by requestId only, and the next sync converges", async () => {
      const { f, target, done, name } = await crashed();
      const journal = (await journalFile(f)).record;
      expect(journal.previousAnnotationDigest).toBe(digestOf((await snapshot(f.root)).annotations[name]!));
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const assessment = await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination });
        expect(assessment.divergedRequestIds).toEqual([journal.requestId]);
        expect(log).toHaveBeenCalledWith("MAGINALIA_SHELF_JOURNAL_DIGEST_DIVERGED", { requestId: journal.requestId });
        expect(JSON.stringify(log.mock.calls)).not.toContain(f.root);
      } finally {
        log.mockRestore();
      }
      // Other Shelf writers are not blocked.
      await commitShelfQuote({
        requestId: `req-${randomUUID()}`, shelfRoot: f.root, expectedShelfId: f.shelfId, coordinationRoot: f.coordinationRoot,
        quote: "別の引用", url: "https://example.test/page", getDate: "202610301200", comment: "", processLabel: "unit"
      });
      // The next sync applies the supplement again and repoints the journal from its current value.
      expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
        .toMatchObject({ supplemented: 1, conflicts: 0 });
      expect((await snapshot(f.root)).annotations[name]).toBe(done.annotations[name]);
      expect((await journalFile(f)).record.annotationDigest).toBe(digestOf(done.annotations[name]!));
      const clean = await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination });
      expect(clean.divergedRequestIds).toEqual([]);
    });

    it("still stops when the annotation matches neither digest (a user edit)", async () => {
      const { f, name } = await crashed();
      const text = (await snapshot(f.root)).annotations[name]!;
      await writeFile(path.join(f.root, "annotations", name), text.replace("引用一", "利用者が直した引用"), "utf8");
      await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination }))
        .rejects.toMatchObject({ code: "shelf-write-receipt-missing" });
    });

    it("reads journals written before the previous digest existed", async () => {
      const f = await fixture();
      await materializeReviewerRecords(f.root, [derived(ID_1, PACKAGE_A, "引用一")], LOOKUP, f.coordination);
      expect((await journalFile(f)).record.previousAnnotationDigest).toBeUndefined();
      const assessment = await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination });
      expect(assessment.divergedRequestIds).toEqual([]);
      expect(assessment.committedRequestIds).toHaveLength(1);
    });
  });

  it("fails closed without writing when the write lease is no longer held", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const before = await snapshot(f.root);
    state.leaseLost = true;
    await expect(materializeReviewerRecords(f.root, [supplemented(one, "selfpublish", "202603040000")], LOOKUP, f.coordination))
      .rejects.toThrow("lease lost");
    expect(await snapshot(f.root)).toEqual(before);
  });

  it("converges after the Book was written but the annotation was not (REV-51)", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
    const initial = await snapshot(f.root);
    const target = supplemented(one, "selfpublish", "202603040000");
    await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination);
    const done = await snapshot(f.root);
    // Crash after the Book step: the annotation (and its journal digest) are still the old ones.
    const name = Object.keys(initial.annotations)[0]!;
    await writeFile(path.join(f.root, "annotations", name), initial.annotations[name]!, "utf8");
    const layout = await resolveShelfWriteLayout({ shelfRoot: f.root, ...f.coordination });
    const journalDir = path.join(layout.coordinationDirectory, "requests");
    const journalName = (await readdir(journalDir)).find((entry) => entry.endsWith(".json"))!;
    const journal = JSON.parse(await readFile(path.join(journalDir, journalName), "utf8")) as Record<string, any>;
    journal.annotationDigest = `sha256:${(await import("node:crypto")).createHash("sha256").update(initial.annotations[name]!).digest("hex")}`;
    await writeFile(path.join(journalDir, journalName), `${JSON.stringify(journal, null, 2)}\n`, "utf8");
    expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 1, conflicts: 0 });
    expect(await snapshot(f.root)).toEqual(done);
    await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
  });
});
