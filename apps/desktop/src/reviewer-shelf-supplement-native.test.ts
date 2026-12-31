/**
 * REV-48, REV-49, REV-50, REV-51 and REV-58 under the native-coordination branch of the Reviewer materializer.
 *
 * The native mutex addon is not available in unit tests, so `withNativeShelfWriteSection` is replaced by
 * a section that still resolves the real layout (marker identity, journals, receipt checks); only the
 * OS mutex is faked. Real two-process exclusion and the real mutex are NOT VERIFIED here.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveShelfWriteLayout } from "./shelf-write-coordination.js";

const state = vi.hoisted(() => ({
  leaseLost: false,
  onAssertHeld: undefined as (() => Promise<void>) | undefined,
  interrupted: [] as string[],
  failAnnotationReplace: false,
  failJournalAfter: undefined as number | undefined,
  journalCalls: 0,
  leasesAbandoned: 0,
  leasesReleased: 0
}));

vi.mock("./shelf-write-core.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shelf-write-core.js")>();
  return {
    ...actual,
    replaceShelfFileIfUnchanged: async (target: string, expected: string, contents: Uint8Array) => {
      if (state.failAnnotationReplace && target.includes(`${path.sep}annotations${path.sep}`)) throw new Error("injected I/O failure");
      return actual.replaceShelfFileIfUnchanged(target, expected, contents);
    }
  };
});

vi.mock("./shelf-write-coordination.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shelf-write-coordination.js")>();
  return {
    ...actual,
    updateCommittedShelfAnnotationDigest: async (options: Parameters<typeof actual.updateCommittedShelfAnnotationDigest>[0]) => {
      if (state.failJournalAfter !== undefined && state.journalCalls++ >= state.failJournalAfter) throw new Error("injected journal failure");
      return actual.updateCommittedShelfAnnotationDigest(options);
    }
  };
});

// Only the OS mutex is replaced: every lease is reported as abandoned so recovery checks run.
vi.mock("./shelf-native-mutex.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shelf-native-mutex.js")>();
  return {
    ...actual,
    acquireShelfMutex: async (options: { shelfId: string }) => {
      state.leasesAbandoned += 1;
      return {
        shelfId: options.shelfId, name: "test", token: "t", abandoned: true, acquiredAt: 0,
        release: () => { state.leasesReleased += 1; },
        assertHeld: async () => undefined,
        state: () => ({ owned: true, ownerThreadId: 0, currentThreadId: 0 })
      };
    }
  };
});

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
          await state.onAssertHeld?.();
        }
      }
    })
  };
});

import { assessShelfWriteRecoveryState, commitShelfQuoteWithNativeLock } from "./shelf-native-write-lock.js";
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
  state.onAssertHeld = undefined;
  state.interrupted = [];
  state.failAnnotationReplace = false;
  state.failJournalAfter = undefined;
  state.leasesAbandoned = 0;
  state.leasesReleased = 0;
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

async function journalFile(f: Fixture, reviewerId?: string): Promise<{ file: string; record: Record<string, any> }> {
  const layout = await resolveShelfWriteLayout({ shelfRoot: f.root, ...f.coordination });
  const directory = path.join(layout.coordinationDirectory, "requests");
  const wanted = reviewerId === undefined ? undefined : `reviewer-${createHash("sha256").update(reviewerId, "utf8").digest("hex")}.json`;
  const name = (await readdir(directory)).find((entry) => wanted === undefined
    ? entry.startsWith("reviewer-") && entry.endsWith(".json")
    : entry === wanted)!;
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
    // A sibling whose source changed in the sidecar blocks the Book as well.
    const changed = supplemented({ ...two, isbn13: "9784101010014" }, "selfpublish", "202603040000");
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

  it("leaves the Book alone when a Book file is unreadable or a sibling's date was changed by the user (REV-49)", async () => {
    const f = await fixture();
    const one = derived(ID_1, PACKAGE_A, "引用一");
    const two = derived(ID_2, PACKAGE_A, "引用二");
    await materializeReviewerRecords(f.root, [one, two], LOOKUP, f.coordination);
    const targets = [supplemented(one, "selfpublish", "202603040000"), supplemented(two, "selfpublish", "202603040000")];
    await writeFile(path.join(f.root, "books", "broken.json"), "{ not json", "utf8");
    const before = await snapshot(f.root).then((value) => value.books);
    expect(await materializeReviewerRecords(f.root, targets, LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 0, supplementConflicts: 2 });
    expect((await snapshot(f.root)).books).toEqual(before);
    await rm(path.join(f.root, "books", "broken.json"));
    const { annotations } = await snapshot(f.root);
    const name = Object.keys(annotations).find((key) => annotations[key]!.includes("引用二"))!;
    const edited = { ...(JSON.parse(annotations[name]!) as Record<string, any>), get: { date: "202001010000" } };
    await writeFile(path.join(f.root, "annotations", name), `${JSON.stringify(edited, null, 2)}\n`, "utf8");
    const untouched = await snapshot(f.root);
    expect(await materializeReviewerRecords(f.root, targets, LOOKUP, f.coordination))
      .toMatchObject({ supplemented: 0, supplementConflicts: 2 });
    expect(await snapshot(f.root)).toEqual(untouched);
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
      const restored = (await journalFile(f)).record;
      expect(restored.annotationDigest).toBe(journalBefore);
      // After a refused replace `previous` points at the would-be new file (accepted if it did land).
      expect(restored.previousAnnotationDigest).toMatch(/^sha256:[0-9a-f]{64}$/u);
      expect(restored.previousAnnotationDigest).not.toBe(journalBefore);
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
    /** Journal repointed and Book written, but the annotation replace fails and so does the restore. */
    async function crashWith(f: Fixture, target: ReturnType<typeof supplemented>, others: readonly unknown[] = []) {
      state.failAnnotationReplace = true;
      state.failJournalAfter = 1;
      state.journalCalls = 0;
      try {
        return await materializeReviewerRecords(f.root, [target, ...others] as never, LOOKUP, f.coordination);
      } finally {
        state.failAnnotationReplace = false;
        state.failJournalAfter = undefined;
      }
    }

    it("accepts the file digest recorded at the repoint, reports it by requestId only, never blocks Collector, and converges", async () => {
      const f = await fixture();
      const one = derived(ID_1, PACKAGE_A, "引用一");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      const target = supplemented(one, "selfpublish", "202603040000");
      expect(await crashWith(f, target)).toMatchObject({ conflicts: 1, supplemented: 0 });
      const crashedSnapshot = await snapshot(f.root);
      const name = Object.keys(crashedSnapshot.annotations)[0]!;
      const journal = (await journalFile(f)).record;
      expect(journal.annotationDigest).not.toBe(digestOf(crashedSnapshot.annotations[name]!));
      expect(journal.previousAnnotationDigest).toBe(digestOf(crashedSnapshot.annotations[name]!));
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const assessment = await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination });
        expect(assessment.divergedRequestIds).toEqual([journal.requestId]);
        expect(log).toHaveBeenCalledWith("MAGINALIA_SHELF_JOURNAL_DIGEST_DIVERGED", { requestId: journal.requestId });
        expect(JSON.stringify(log.mock.calls)).not.toContain(f.root);
        // The Collector writer goes through the real native-lock path with an abandoned mutex, so the
        // recovery check runs before its write.
        const receipt = await commitShelfQuoteWithNativeLock({
          requestId: `req-${randomUUID()}`, shelfRoot: f.root, expectedShelfId: f.shelfId, coordinationRoot: f.coordinationRoot,
          quote: "別の引用", url: "https://example.test/page", getDate: "202610301200", comment: "", processLabel: "unit"
        });
        expect(receipt.state).toBe("committed");
      } finally {
        log.mockRestore();
      }
      expect(state.leasesAbandoned).toBeGreaterThan(0);
      expect(state.leasesReleased).toBe(state.leasesAbandoned);
      // The next sync applies the supplement again, repoints from the current value and clears `previous`.
      expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
        .toMatchObject({ supplemented: 1, conflicts: 0 });
      const done = await snapshot(f.root);
      expect(parsed(done.annotations).find((value) => value.source.kind === "selfpublish")).toBeDefined();
      const after = (await journalFile(f)).record;
      expect(after.annotationDigest).toBe(digestOf(done.annotations[name]!));
      expect(after.previousAnnotationDigest).toBeUndefined();
      expect((await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).divergedRequestIds).toEqual([]);
    });

    it("keeps accepting the user's edited file after a crash (previous is the file digest, not the journal's old value)", async () => {
      const f = await fixture();
      const one = derived(ID_1, PACKAGE_A, "引用一");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      const { annotations } = await snapshot(f.root);
      const name = Object.keys(annotations)[0]!;
      const edited = { ...(JSON.parse(annotations[name]!) as Record<string, any>), privateMemo: "利用者が直したメモ" };
      const editedText = `${JSON.stringify(edited, null, 2)}\n`;
      await writeFile(path.join(f.root, "annotations", name), editedText, "utf8");
      const target = supplemented(one, "selfpublish", "202603040000");
      await crashWith(f, target);
      expect((await journalFile(f)).record.previousAnnotationDigest).toBe(digestOf(editedText));
      const assessment = await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination });
      expect(assessment.divergedRequestIds).toHaveLength(1);
      expect(await materializeReviewerRecords(f.root, [target], LOOKUP, f.coordination))
        .toMatchObject({ supplemented: 1, conflicts: 0 });
      const done = await snapshot(f.root);
      expect(parsed(done.annotations)[0]).toMatchObject({ privateMemo: "利用者が直したメモ", get: { date: "202603040000" } });
      expect((await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).divergedRequestIds).toEqual([]);
    });

    it("survives consecutive crashes: a second supplement after the first crash keeps the on-disk file accepted", async () => {
      const f = await fixture();
      const one = derived(ID_1, PACKAGE_A, "引用一");
      // A second package shares the Book, so it is never rewritten and both supplements are annotation-only.
      const other = { ...derived(ID_2, PACKAGE_B, "別の引用"), provenanceDerived: undefined };
      await materializeReviewerRecords(f.root, [one, other], LOOKUP, f.coordination);
      const original = (await snapshot(f.root)).annotations;
      const name = Object.keys(original).find((key) => original[key]!.includes("引用一"))!;
      await crashWith(f, supplemented(one, "book", "202603040000"), [other]);
      const second = supplemented(one, "book", "202501020000");
      await crashWith(f, second, [other]);
      const journal = (await journalFile(f, ID_1)).record;
      expect(journal.previousAnnotationDigest).toBe(digestOf(original[name]!)); // still the file that is on disk
      expect((await snapshot(f.root)).annotations[name]).toBe(original[name]);
      await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toMatchObject({
        divergedRequestIds: [journal.requestId]
      });
      expect(await materializeReviewerRecords(f.root, [second, other] as never, LOOKUP, f.coordination))
        .toMatchObject({ supplemented: 1, conflicts: 0 });
      expect(JSON.parse((await snapshot(f.root)).annotations[name]!)).toMatchObject({ get: { date: "202501020000" } });
      expect((await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).divergedRequestIds).toEqual([]);
    });

    it("still stops when the annotation matches neither digest (a user edit)", async () => {
      const f = await fixture();
      const one = derived(ID_1, PACKAGE_A, "引用一");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      await crashWith(f, supplemented(one, "selfpublish", "202603040000"));
      const { annotations } = await snapshot(f.root);
      const name = Object.keys(annotations)[0]!;
      await writeFile(path.join(f.root, "annotations", name), annotations[name]!.replace("引用一", "利用者が直した引用"), "utf8");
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

    it("rejects a previous digest on a record that is not a committed Reviewer record", async () => {
      const f = await fixture();
      await materializeReviewerRecords(f.root, [derived(ID_1, PACKAGE_A, "引用一")], LOOKUP, f.coordination);
      const { file, record } = await journalFile(f);
      const { committedAt: _committedAt, ...staged } = record;
      await writeFile(file, `${JSON.stringify({ ...staged, state: "staged", previousAnnotationDigest: digestOf("x") }, null, 2)}\n`, "utf8");
      await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination }))
        .rejects.toMatchObject({ code: "shelf-write-journal-invalid" });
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

  describe("correction made in the Reviewer (REV-58)", () => {
    const plain = (id: string, packageId: string, quote: string) => ({ ...derived(id, packageId, quote), provenanceDerived: undefined });

    it("updates the annotation and its receipt, and later syncs and recovery checks stay green", async () => {
      const f = await fixture();
      const one = plain(ID_1, PACKAGE_A, "誤った引用");
      const other = plain(ID_2, PACKAGE_B, "別の引用");
      await materializeReviewerRecords(f.root, [one, other], LOOKUP, f.coordination);
      const before = await snapshot(f.root);
      const fixed = { ...one, quote: "正しい引用", pageLabel: "34" };
      expect(await materializeReviewerRecords(f.root, [fixed, other], LOOKUP, f.coordination))
        .toMatchObject({ corrected: 1, unchanged: 1, conflicts: 0 });
      const after = await snapshot(f.root);
      expect(after.books).toEqual(before.books);
      expect(Object.keys(after.annotations).sort()).toEqual(Object.keys(before.annotations).sort());
      const changed = Object.keys(after.annotations).filter((name) => after.annotations[name] !== before.annotations[name]);
      expect(changed).toHaveLength(1);
      expect(JSON.parse(after.annotations[changed[0]!]!)).toMatchObject({ quote: "正しい引用", location: { page: 34 } });
      const journal = (await journalFile(f, ID_1)).record;
      expect(journal.annotationDigest).toBe(digestOf(after.annotations[changed[0]!]!));
      expect(journal.previousAnnotationDigest).toBeUndefined();
      expect((await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).divergedRequestIds).toEqual([]);
      expect(await materializeReviewerRecords(f.root, [fixed, other], LOOKUP, f.coordination))
        .toMatchObject({ corrected: 0, unchanged: 2, conflicts: 0 });
      expect(await snapshot(f.root)).toEqual(after);
    });

    it("restores the receipt when the file cannot be replaced, and finishes on the next sync", async () => {
      const f = await fixture();
      const one = plain(ID_1, PACKAGE_A, "誤った引用");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      const before = await snapshot(f.root);
      const recorded = (await journalFile(f)).record.annotationDigest;
      const fixed = { ...one, quote: "正しい引用" };
      state.failAnnotationReplace = true;
      expect(await materializeReviewerRecords(f.root, [fixed], LOOKUP, f.coordination)).toMatchObject({ corrected: 0, conflicts: 1 });
      state.failAnnotationReplace = false;
      expect(await snapshot(f.root)).toEqual(before);
      expect((await journalFile(f)).record.annotationDigest).toBe(recorded);
      await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
      expect(await materializeReviewerRecords(f.root, [fixed], LOOKUP, f.coordination)).toMatchObject({ corrected: 1, conflicts: 0 });
      expect(parsed((await snapshot(f.root)).annotations)[0]).toMatchObject({ quote: "正しい引用" });
    });

    it("finishes on the next sync after a crash between the journal repoint and the file replace", async () => {
      const f = await fixture();
      const one = plain(ID_1, PACKAGE_A, "誤った引用");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      const before = await snapshot(f.root);
      const fixed = { ...one, quote: "正しい引用" };
      state.failAnnotationReplace = true;
      state.failJournalAfter = 1;
      state.journalCalls = 0;
      expect(await materializeReviewerRecords(f.root, [fixed], LOOKUP, f.coordination)).toMatchObject({ corrected: 0, conflicts: 1 });
      state.failAnnotationReplace = false;
      state.failJournalAfter = undefined;
      expect(await snapshot(f.root)).toEqual(before);
      expect((await journalFile(f)).record.annotationDigest).not.toBe(digestOf(Object.values(before.annotations)[0]!));
      expect(await materializeReviewerRecords(f.root, [fixed], LOOKUP, f.coordination)).toMatchObject({ corrected: 1, conflicts: 0 });
      const done = await snapshot(f.root);
      expect(parsed(done.annotations)).toHaveLength(1);
      expect(parsed(done.annotations)[0]).toMatchObject({ quote: "正しい引用" });
      expect((await journalFile(f)).record.annotationDigest).toBe(digestOf(Object.values(done.annotations)[0]!));
      expect((await assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).divergedRequestIds).toEqual([]);
    });

    it("writes nothing when a Shelf directory was swapped under the lease", async () => {
      const f = await fixture();
      const one = plain(ID_1, PACKAGE_A, "誤った引用");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      const before = await snapshot(f.root);
      state.onAssertHeld = async () => {
        state.onAssertHeld = undefined;
        await rename(path.join(f.root, "books"), path.join(f.root, "books-before"));
        await mkdir(path.join(f.root, "books"));
      };
      await expect(materializeReviewerRecords(f.root, [{ ...one, quote: "正しい引用" }], LOOKUP, f.coordination)).rejects.toThrow();
      expect((await snapshot(f.root)).annotations).toEqual(before.annotations);
    });

    it("writes nothing when the lease is lost", async () => {
      const f = await fixture();
      const one = plain(ID_1, PACKAGE_A, "誤った引用");
      await materializeReviewerRecords(f.root, [one], LOOKUP, f.coordination);
      const before = await snapshot(f.root);
      state.leaseLost = true;
      await expect(materializeReviewerRecords(f.root, [{ ...one, quote: "正しい引用" }], LOOKUP, f.coordination)).rejects.toThrow("lease lost");
      expect(await snapshot(f.root)).toEqual(before);
    });

    it("applies a correction and a supplement of a shared Book in one sync", async () => {
      const f = await fixture();
      const one = derived(ID_1, PACKAGE_A, "引用一");
      const two = derived(ID_2, PACKAGE_A, "誤った引用");
      await materializeReviewerRecords(f.root, [one, two], LOOKUP, f.coordination);
      const targets = [
        supplemented(one, "selfpublish", "202603040000"),
        supplemented({ ...two, quote: "正しい引用" }, "selfpublish", "202603040000")
      ];
      expect(await materializeReviewerRecords(f.root, targets, LOOKUP, f.coordination))
        .toMatchObject({ corrected: 1, supplemented: 2, conflicts: 0 });
      const after = await snapshot(f.root);
      expect(parsed(after.annotations).map((value) => value.quote).sort()).toEqual(["引用一", "正しい引用"].sort());
      expect(parsed(after.books)[0]).toMatchObject({ source: { kind: "selfpublish" } });
      expect(await materializeReviewerRecords(f.root, targets, LOOKUP, f.coordination))
        .toMatchObject({ corrected: 0, supplemented: 0, unchanged: 2, conflicts: 0 });
      await expect(assessShelfWriteRecoveryState({ shelfRoot: f.root, ...f.coordination })).resolves.toBeDefined();
    });
  });
});
