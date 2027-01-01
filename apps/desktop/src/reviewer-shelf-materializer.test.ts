import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateShelfEntity } from "@maginalia/format";
import { materializeReviewerRecords } from "./reviewer-shelf-materializer";

const ISBN = "9780306406157";
const PACKAGE_ID = "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAV";
const LOOKUP = async () => ({ status: "not-found" });
let roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

async function shelfRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "maginalia-shelf-v04-日本語-"));
  roots.push(root);
  await writeFile(path.join(root, "library.json"), JSON.stringify({
    type: "library", version: "0.1", name: "私有棚", booksPath: "books", annotationsPath: "annotations"
  }), "utf8");
  return root;
}

function approved(annotationId: string, packageId: string, quote: string) {
  return {
    annotationId,
    reviewState: "APPROVED" as const,
    packageId,
    sourceKind: "book" as const,
    getDate: "202602011230",
    isbn13: ISBN,
    title: "日本語の書名",
    authors: ["著者名"],
    publisher: "出版社",
    year: 2024,
    quote,
    pageLabel: "12",
    comment: "Reviewer comment"
  };
}

async function entityFiles(directory: string): Promise<Record<string, unknown>[]> {
  return Promise.all((await readdir(directory)).filter((name) => name.endsWith(".json")).map(async (name) =>
    JSON.parse(await readFile(path.join(directory, name), "utf8")) as Record<string, unknown>));
}

describe("Shelf v0.4 Reviewer materializer", () => {
  it("writes current records once, reuses one Book for another quote, and refuses a record whose source changed", async () => {
    const root = await shelfRoot();
    const first = approved("123e4567-e89b-42d3-a456-426614174000", PACKAGE_ID, "日本語の引用一");
    const second = approved("123e4567-e89b-42d3-a456-426614174001", "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAW", "日本語の引用二");
    expect(await materializeReviewerRecords(root, [first], LOOKUP)).toMatchObject({ materialized: 1, unchanged: 0, conflicts: 0, pending: [] });
    expect(await materializeReviewerRecords(root, [second], LOOKUP)).toMatchObject({ materialized: 1, unchanged: 0, conflicts: 0, pending: [] });
    expect(await materializeReviewerRecords(root, [first], LOOKUP)).toMatchObject({ materialized: 0, unchanged: 1, conflicts: 0, pending: [] });
    expect(await materializeReviewerRecords(root, [{ ...first, quote: "書き換えた引用", isbn13: "9784101010014" }], LOOKUP))
      .toMatchObject({ materialized: 0, unchanged: 0, corrected: 0, conflicts: 1, pending: [] });

    const books = await entityFiles(path.join(root, "books"));
    const annotations = await entityFiles(path.join(root, "annotations"));
    expect(books).toHaveLength(1);
    expect(annotations).toHaveLength(2);
    expect(books[0]).toMatchObject({
      version: "0.4", source: { kind: "book" }, get: { date: "202602011230" }, isbn13: ISBN,
      title: "日本語の書名", authors: ["著者名"]
    });
    expect(annotations.map((annotation) => annotation.id).every((id) => typeof id === "string" && id.startsWith("ann:"))).toBe(true);
    for (const annotation of annotations) expect(validateShelfEntity("annotation", annotation).valid).toBe(true);
  });

  it("stores verified canonical Handwritten bytes under portable Shelf paths", async () => {
    const root = await shelfRoot();
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0x10, 0x20, 0x30]);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const record = {
      annotationId: "123e4567-e89b-42d3-a456-426614174002",
      reviewState: "APPROVED" as const,
      packageId: "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAY",
      sourceKind: "Handwritten" as const,
      getDate: "202603021415",
      isbn13: null,
      url: null,
      title: "手書き資料",
      authors: [],
      quote: "筆記された引用",
      pageLabel: "3",
      comment: "原資料の記録",
      sourceFiles: [{ path: "images/手書き資料.jpg", mediaType: "image/jpeg" as const, sha256, originalName: "手書き資料.jpg", bytes }]
    };
    const result = await materializeReviewerRecords(root, [record], LOOKUP);
    expect(result).toMatchObject({ materialized: 1, pending: [], conflicts: 0 });
    const [book] = await entityFiles(path.join(root, "books"));
    const [annotation] = await entityFiles(path.join(root, "annotations"));
    expect(book).toMatchObject({ version: "0.4", source: { kind: "Handwritten", files: [{ mediaType: "image/jpeg", sha256 }] } });
    expect(annotation).toMatchObject({ version: "0.4", get: { date: "202603021415" }, source: { kind: "Handwritten", files: [{ sha256 }] } });
    const shelfFile = (book.source as { files: { path: string }[] }).files[0]!.path;
    expect(shelfFile).toContain("sources/");
    expect(shelfFile).toContain("手書き資料.jpg");
    expect(await readFile(path.join(root, ...shelfFile.split("/")))).toEqual(Buffer.from(bytes));
    expect(validateShelfEntity("book", book).valid).toBe(true);
    expect(validateShelfEntity("annotation", annotation).valid).toBe(true);
  });

  it("recognizes an unchanged legacy v0.1 Reviewer alias without creating a v0.4 duplicate", async () => {
    const root = await shelfRoot();
    const annotationId = "123e4567-e89b-42d3-a456-426614174004";
    const record = {
      annotationId, reviewState: "APPROVED" as const, isbn13: ISBN,
      quote: "既存引用", pageLabel: "8", comment: "旧メモ"
    };
    const canonical = JSON.stringify({
      annotationId,
      comment: record.comment,
      isbn13: ISBN,
      pageLabel: record.pageLabel,
      quote: record.quote,
      reviewState: "APPROVED"
    });
    const legacyDigest = `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
    await mkdir(path.join(root, "books"), { recursive: true });
    await mkdir(path.join(root, "annotations"), { recursive: true });
    await writeFile(path.join(root, "books", "legacy.json"), JSON.stringify({
      type: "book", version: "0.1", id: `isbn:${ISBN}`, isbn13: ISBN, title: "既存書", authors: ["著者"]
    }), "utf8");
    const legacyAnnotation = {
      type: "annotation", version: "0.1", id: "ann:01J0A1B2C3D4E5F6G7H8J9K0M1",
      source: `isbn:${ISBN}`, location: { page: 8 }, quote: "既存引用", privateMemo: "旧メモ",
      deviceMetadata: { maginaliaReviewer: { version: 1, annotationId, digest: legacyDigest } }
    };
    await writeFile(path.join(root, "annotations", "legacy.json"), JSON.stringify(legacyAnnotation), "utf8");
    const result = await materializeReviewerRecords(root, [record], LOOKUP);
    expect(result).toMatchObject({ materialized: 0, unchanged: 1, conflicts: 0, pending: [] });
    expect(await readdir(path.join(root, "books"))).toEqual(["legacy.json"]);
    expect(await readdir(path.join(root, "annotations"))).toEqual(["legacy.json"]);
  });

  it("leaves legacy Books unchanged while writing new Reviewer data with a v0.4 Book", async () => {
    const root = await shelfRoot();
    const booksDirectory = path.join(root, "books");
    await mkdir(booksDirectory, { recursive: true });
    const legacyBook = path.join(booksDirectory, "legacy.json");
    const legacyText = JSON.stringify({
      type: "book", version: "0.1", id: `isbn:${ISBN}`, isbn13: ISBN, title: "既存の旧形式書籍", authors: ["旧著者"]
    });
    await writeFile(legacyBook, legacyText, "utf8");

    const result = await materializeReviewerRecords(root, [approved(
      "123e4567-e89b-42d3-a456-426614174005", PACKAGE_ID, "新しい引用"
    )], LOOKUP);

    expect(result).toMatchObject({ materialized: 1, unchanged: 0, conflicts: 0, pending: [] });
    expect(await readFile(legacyBook, "utf8")).toBe(legacyText);
    const books = await entityFiles(booksDirectory);
    expect(books).toHaveLength(2);
    expect(books.some((book) => book.version === "0.4" && book.isbn13 === ISBN)).toBe(true);
  });

  it("does not write outside configured Shelf directories", async () => {
    const root = await shelfRoot();
    await mkdir(path.join(root, "outside"));
    await writeFile(path.join(root, "library.json"), JSON.stringify({
      type: "library", version: "0.1", name: "Private", booksPath: "../outside", annotationsPath: "annotations"
    }), "utf8");
    await expect(materializeReviewerRecords(root, [approved("123e4567-e89b-42d3-a456-426614174003", PACKAGE_ID, "quote")], LOOKUP))
      .rejects.toThrow("paths are invalid");
    expect(await readdir(path.join(root, "outside"))).toEqual([]);
  });

  it("writes derived provenance with a marker and is a no-op on the second sync (REV-42, REV-44)", async () => {
    const root = await shelfRoot();
    const derived = { ...approved("123e4567-e89b-42d3-a456-426614174000", PACKAGE_ID, "日本語の引用"), provenanceDerived: true };
    expect(await materializeReviewerRecords(root, [derived], LOOKUP)).toMatchObject({ materialized: 1, unchanged: 0, conflicts: 0, pending: [] });
    const directory = path.join(root, "annotations");
    const snapshot = async () => Promise.all((await readdir(directory)).map(async (name) =>
      [name, await readFile(path.join(directory, name), "utf8")] as const));
    const before = await snapshot();
    const books = await entityFiles(path.join(root, "books"));
    expect(await materializeReviewerRecords(root, [derived], LOOKUP)).toMatchObject({ materialized: 0, unchanged: 1, conflicts: 0, pending: [] });
    expect(await snapshot()).toEqual(before);
    expect(await entityFiles(path.join(root, "books"))).toEqual(books);
    const [annotation] = await entityFiles(directory);
    expect(annotation.deviceMetadata).toMatchObject({
      maginaliaReviewer: { version: 2, provenance: "derived", derivedFields: ["sourceKind", "getDate"] }
    });
    expect(validateShelfEntity("annotation", annotation).valid).toBe(true);
  });

  it("writes no provenance marker for schema 2/3 records (REV-43)", async () => {
    const root = await shelfRoot();
    await materializeReviewerRecords(root, [approved("123e4567-e89b-42d3-a456-426614174000", PACKAGE_ID, "日本語の引用")], LOOKUP);
    const [annotation] = await entityFiles(path.join(root, "annotations"));
    const metadata = (annotation.deviceMetadata as { maginaliaReviewer: Record<string, unknown> }).maginaliaReviewer;
    expect(Object.keys(metadata).sort()).toEqual(["annotationId", "digest", "packageId", "version"]);
  });

  describe("provenance supplement (REV-48..51)", () => {
    const ID_A = "123e4567-e89b-42d3-a456-426614174000";
    const ID_B = "123e4567-e89b-42d3-a456-426614174001";
    const derivedOf = (id: string, quote: string) => ({ ...approved(id, PACKAGE_ID, quote), provenanceDerived: true });
    const supplementOf = (record: ReturnType<typeof derivedOf>, sourceKind: "book" | "selfpublish", getDate: string) => {
      const { provenanceDerived: _derived, ...rest } = record;
      return { ...rest, sourceKind, getDate, provenanceSupplemented: true };
    };
    async function readAll(root: string) {
      const read = async (dir: string) => Object.fromEntries(await Promise.all((await readdir(path.join(root, dir)))
        .filter((name) => name.endsWith(".json")).map(async (name) =>
          [name, await readFile(path.join(root, dir, name), "utf8")] as const)));
      return { books: await read("books"), annotations: await read("annotations") };
    }
    const only = (files: Record<string, string>) => JSON.parse(Object.values(files)[0]!) as Record<string, any>;

    it("replaces derived values in place without a journal, keeps user edits, and re-supplements (REV-48)", async () => {
      const root = await shelfRoot();
      const derived = derivedOf(ID_A, "日本語の引用");
      await materializeReviewerRecords(root, [derived], LOOKUP);
      const first = await readAll(root);
      const annotationName = Object.keys(first.annotations)[0]!;
      const edited: Record<string, any> = { ...only(first.annotations), privateMemo: "ユーザーが直したメモ" };
      await writeFile(path.join(root, "annotations", annotationName), `${JSON.stringify(edited, null, 2)}\n`, "utf8");
      // Without a write journal the Book is never rewritten, so only a same-kind supplement applies.
      const supplemented = supplementOf(derived, "book", "202603040000");
      expect(await materializeReviewerRecords(root, [supplemented], LOOKUP))
        .toMatchObject({ materialized: 0, unchanged: 0, conflicts: 0, supplemented: 1, supplementConflicts: 0 });
      const after = await readAll(root);
      const annotation = only(after.annotations);
      expect(annotation.id).toBe(edited.id);
      expect(annotation).toMatchObject({
        privateMemo: "ユーザーが直したメモ", get: { date: "202603040000" }, source: { kind: "book" },
        deviceMetadata: { maginaliaReviewer: { provenance: "supplemented", derivedFields: ["sourceKind", "getDate"] } }
      });
      expect(after.books).toEqual(first.books);
      expect(validateShelfEntity("annotation", annotation).valid).toBe(true);
      expect(await readdir(path.join(root, "annotations"))).toEqual([annotationName]);
      // Idempotent, then corrected again.
      expect(await materializeReviewerRecords(root, [supplemented], LOOKUP)).toMatchObject({ unchanged: 1, supplemented: 0, conflicts: 0 });
      expect(await readAll(root)).toEqual(after);
      expect(await materializeReviewerRecords(root, [supplementOf(derived, "book", "202608270000")], LOOKUP))
        .toMatchObject({ supplemented: 1, conflicts: 0 });
      expect(only((await readAll(root)).annotations)).toMatchObject({ get: { date: "202608270000" } });
      // A kind change would need the Book: refused, nothing written.
      const settled = await readAll(root);
      expect(await materializeReviewerRecords(root, [supplementOf(derived, "selfpublish", "202603040000")], LOOKUP))
        .toMatchObject({ supplemented: 0, supplementConflicts: 1, conflicts: 1 });
      expect(await readAll(root)).toEqual(settled);
    });

    it("marks a supplement equal to the provisional values as supplemented", async () => {
      const root = await shelfRoot();
      const derived = derivedOf(ID_A, "日本語の引用");
      await materializeReviewerRecords(root, [derived], LOOKUP);
      expect(await materializeReviewerRecords(root, [supplementOf(derived, "book", derived.getDate)], LOOKUP))
        .toMatchObject({ supplemented: 1, conflicts: 0 });
      expect(only((await readAll(root)).annotations).deviceMetadata.maginaliaReviewer.provenance).toBe("supplemented");
    });

    it("does not overwrite get.date or source.kind that the user changed on the Shelf", async () => {
      const root = await shelfRoot();
      const derived = derivedOf(ID_A, "日本語の引用");
      await materializeReviewerRecords(root, [derived], LOOKUP);
      const { annotations } = await readAll(root);
      const name = Object.keys(annotations)[0]!;
      const edited = { ...only(annotations), get: { date: "202001010000" } };
      await writeFile(path.join(root, "annotations", name), `${JSON.stringify(edited, null, 2)}\n`, "utf8");
      const before = await readAll(root);
      expect(await materializeReviewerRecords(root, [supplementOf(derived, "book", "202603040000")], LOOKUP))
        .toMatchObject({ supplemented: 0, supplementConflicts: 1, conflicts: 1 });
      expect(await readAll(root)).toEqual(before);
    });

    it("writes a never-synced supplemented record with the supplemented marker (REV-48)", async () => {
      const root = await shelfRoot();
      const record = supplementOf(derivedOf(ID_A, "日本語の引用"), "selfpublish", "202603040000");
      expect(await materializeReviewerRecords(root, [record], LOOKUP)).toMatchObject({ materialized: 1, conflicts: 0 });
      expect(only((await readAll(root)).annotations).deviceMetadata.maginaliaReviewer)
        .toMatchObject({ provenance: "supplemented", derivedFields: ["sourceKind", "getDate"] });
      expect(await materializeReviewerRecords(root, [record], LOOKUP)).toMatchObject({ unchanged: 1, materialized: 0 });
    });

    it("does not touch kind or date when the source changed (REV-50)", async () => {
      const root = await shelfRoot();
      const derived = derivedOf(ID_A, "日本語の引用");
      await materializeReviewerRecords(root, [derived], LOOKUP);
      const before = await readAll(root);
      const changed = supplementOf({ ...derived, isbn13: "9784101010014" }, "selfpublish", "202603040000");
      expect(await materializeReviewerRecords(root, [changed], LOOKUP)).toMatchObject({ conflicts: 1, supplemented: 0 });
      expect(await readAll(root)).toEqual(before);
    });

    it("writes nothing when the URL changed, or the text was corrected differently on both sides (REV-50)", async () => {
      const root = await shelfRoot();
      const derived = derivedOf(ID_A, "日本語の引用");
      await materializeReviewerRecords(root, [derived], LOOKUP);
      const before = await readAll(root);
      const moved = supplementOf({ ...derived, url: "https://example.test/別のページ" } as typeof derived, "book", "202603040000");
      expect(await materializeReviewerRecords(root, [moved], LOOKUP)).toMatchObject({ conflicts: 1, supplemented: 0, corrected: 0 });
      expect(await readAll(root)).toEqual(before);
      const name = Object.keys(before.annotations)[0]!;
      await writeFile(path.join(root, "annotations", name), `${JSON.stringify({ ...only(before.annotations), quote: "本棚で直した引用" }, null, 2)}\n`, "utf8");
      const edited = await readAll(root);
      const both = supplementOf({ ...derived, quote: "レビュワーで直した引用" }, "book", "202603040000");
      expect(await materializeReviewerRecords(root, [both], LOOKUP)).toMatchObject({ conflicts: 1, supplemented: 0, corrected: 0 });
      expect(await readAll(root)).toEqual(edited);
    });

    it("writes nothing when the source files changed (REV-50)", async () => {
      const root = await shelfRoot();
      const source = (text: string) => {
        const bytes = Uint8Array.from([0xff, 0xd8, 0xff, ...Buffer.from(text)]);
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        return [{ path: "images/原資料.jpg", mediaType: "image/jpeg" as const, sha256, originalName: "原資料.jpg", bytes }];
      };
      const record = { ...approved(ID_A, PACKAGE_ID, "筆記の引用"), sourceKind: "Handwritten" as const, isbn13: null, url: null, sourceFiles: source("a") };
      expect(await materializeReviewerRecords(root, [record], LOOKUP)).toMatchObject({ materialized: 1 });
      const before = await readAll(root);
      expect(await materializeReviewerRecords(root, [{ ...record, sourceFiles: source("b") }], LOOKUP))
        .toMatchObject({ conflicts: 1, corrected: 0, materialized: 0 });
      expect(await readAll(root)).toEqual(before);
    });

    it("leaves a Book shared with another record alone and reports a kind mismatch (REV-49)", async () => {
      const root = await shelfRoot();
      const derived = derivedOf(ID_A, "日本語の引用");
      const other = approved(ID_B, "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAW", "別の引用");
      await materializeReviewerRecords(root, [derived, other], LOOKUP);
      const before = await readAll(root);
      expect(Object.keys(before.books)).toHaveLength(1);
      expect(await materializeReviewerRecords(root, [supplementOf(derived, "selfpublish", "202603040000"), other], LOOKUP))
        .toMatchObject({ conflicts: 1, supplementConflicts: 1, supplemented: 0 });
      expect(await readAll(root)).toEqual(before);
      // Same kind: only the annotation is updated, the Book is untouched.
      expect(await materializeReviewerRecords(root, [supplementOf(derived, "book", "202603040000"), other], LOOKUP))
        .toMatchObject({ supplemented: 1, conflicts: 0 });
      const after = await readAll(root);
      expect(after.books).toEqual(before.books);
      const updated = Object.values(after.annotations).map((text) => JSON.parse(text) as Record<string, any>)
        .find((value) => value.deviceMetadata.maginaliaReviewer.annotationId === ID_A)!;
      expect(updated.get.date).toBe("202603040000");
    });

    it("converges after an interrupted application (REV-51)", async () => {
      const root = await shelfRoot();
      const first = derivedOf(ID_A, "引用一");
      const second = derivedOf(ID_B, "引用二");
      await materializeReviewerRecords(root, [first, second], LOOKUP);
      const initial = await readAll(root);
      const targets = [supplementOf(first, "book", "202603040000"), supplementOf(second, "book", "202603040000")];
      await materializeReviewerRecords(root, targets, LOOKUP);
      const done = await readAll(root);
      // Simulate a crash after the first annotation was written: restore the second one.
      const secondName = Object.keys(initial.annotations).find((name) => initial.annotations[name]!.includes(ID_B))!;
      await writeFile(path.join(root, "annotations", secondName), initial.annotations[secondName]!, "utf8");
      expect(await materializeReviewerRecords(root, targets, LOOKUP))
        .toMatchObject({ supplemented: 1, unchanged: 1, conflicts: 0, materialized: 0 });
      expect(await readAll(root)).toEqual(done);
      expect(Object.keys(done.books)).toHaveLength(1);
    });
  });

  describe("correction made in the Reviewer (REV-58)", () => {
    const ID = "123e4567-e89b-42d3-a456-426614174000";
    async function onlyAnnotation(root: string): Promise<{ file: string; value: Record<string, any> }> {
      const directory = path.join(root, "annotations");
      const names = (await readdir(directory)).filter((name) => name.endsWith(".json"));
      expect(names).toHaveLength(1);
      const file = path.join(directory, names[0]!);
      return { file, value: JSON.parse(await readFile(file, "utf8")) as Record<string, any> };
    }
    async function edit(root: string, patch: Record<string, unknown>): Promise<void> {
      const { file, value } = await onlyAnnotation(root);
      await writeFile(file, `${JSON.stringify({ ...value, ...patch }, null, 2)}\n`, "utf8");
    }

    it("updates quote, page and comment in place under the same ID, then is a no-op", async () => {
      const root = await shelfRoot();
      const first = approved(ID, PACKAGE_ID, "誤った引用");
      await materializeReviewerRecords(root, [first], LOOKUP);
      const before = await onlyAnnotation(root);
      const fixed = { ...first, quote: "正しい引用", pageLabel: "34", comment: "" };
      expect(await materializeReviewerRecords(root, [fixed], LOOKUP))
        .toMatchObject({ corrected: 1, unchanged: 0, materialized: 0, conflicts: 0 });
      const after = await onlyAnnotation(root);
      expect(after.value).toMatchObject({ id: before.value.id, source: before.value.source, quote: "正しい引用", location: { page: 34 } });
      expect(after.value).not.toHaveProperty("privateMemo");
      expect(validateShelfEntity("annotation", after.value).valid).toBe(true);
      expect(await materializeReviewerRecords(root, [fixed], LOOKUP)).toMatchObject({ corrected: 0, unchanged: 1, conflicts: 0 });
      // Back to the original text, and corrected once more.
      expect(await materializeReviewerRecords(root, [first], LOOKUP)).toMatchObject({ corrected: 1, conflicts: 0 });
      expect((await onlyAnnotation(root)).value).toMatchObject({ quote: "誤った引用", privateMemo: "Reviewer comment" });
    });

    it("keeps a field the user changed on the Shelf when the Reviewer did not touch it", async () => {
      const root = await shelfRoot();
      const first = approved(ID, PACKAGE_ID, "誤った引用");
      await materializeReviewerRecords(root, [first], LOOKUP);
      await edit(root, { privateMemo: "本棚で書いたメモ" });
      const fixed = { ...first, quote: "正しい引用" };
      expect(await materializeReviewerRecords(root, [fixed], LOOKUP)).toMatchObject({ corrected: 1, conflicts: 0 });
      expect((await onlyAnnotation(root)).value).toMatchObject({ quote: "正しい引用", privateMemo: "本棚で書いたメモ" });
      expect(await materializeReviewerRecords(root, [fixed], LOOKUP)).toMatchObject({ unchanged: 1, conflicts: 0 });
    });

    it("writes nothing when both sides changed a field, until the Reviewer has the Shelf's text", async () => {
      const root = await shelfRoot();
      const first = approved(ID, PACKAGE_ID, "誤った引用");
      await materializeReviewerRecords(root, [first], LOOKUP);
      await edit(root, { quote: "本棚で直した引用" });
      const before = (await onlyAnnotation(root)).value;
      expect(await materializeReviewerRecords(root, [{ ...first, quote: "レビュワーで直した引用", pageLabel: "99" }], LOOKUP))
        .toMatchObject({ corrected: 0, conflicts: 1 });
      expect((await onlyAnnotation(root)).value).toEqual(before);
      const agreed = { ...first, quote: "本棚で直した引用" };
      expect(await materializeReviewerRecords(root, [agreed], LOOKUP)).toMatchObject({ corrected: 1, conflicts: 0 });
      expect((await onlyAnnotation(root)).value.quote).toBe("本棚で直した引用");
      expect(await materializeReviewerRecords(root, [{ ...agreed, pageLabel: "99" }], LOOKUP)).toMatchObject({ corrected: 1, conflicts: 0 });
      expect((await onlyAnnotation(root)).value.location).toEqual({ page: 99 });
    });

    it("accepts the same correction made independently on both sides", async () => {
      const root = await shelfRoot();
      const first = approved(ID, PACKAGE_ID, "誤った引用");
      await materializeReviewerRecords(root, [first], LOOKUP);
      await edit(root, { quote: "正しい引用", location: { page: 34 }, privateMemo: "直したメモ" });
      const same = { ...first, quote: "正しい引用", pageLabel: "34", comment: "直したメモ" };
      expect(await materializeReviewerRecords(root, [same], LOOKUP)).toMatchObject({ corrected: 1, conflicts: 0 });
      expect(await materializeReviewerRecords(root, [same], LOOKUP)).toMatchObject({ corrected: 0, unchanged: 1, conflicts: 0 });
    });
  });
});
