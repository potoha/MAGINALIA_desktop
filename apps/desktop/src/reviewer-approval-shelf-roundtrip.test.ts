import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfiguredPrivateShelf } from "./configured-private-shelf";
import { LibraryService } from "./library-service";
import { materializeApprovedReviewerRecords } from "./reviewer-approval-materializer";
import { materializeReviewerRecords } from "./reviewer-shelf-materializer";
import type { ReviewerShelfSyncResult } from "./reviewer-shelf-sync";
import { ShelfLocationRegistry } from "./shelf-location-registry";

const ISBN = "9780306406157";
const ANNOTATION_ID = "123e4567-e89b-42d3-a456-426614174000";
const LOOKUP = async () => ({ status: "not-found" as const });
let roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

describe("Reviewer approval to Desktop Shelf round trip", () => {
  it("shows an approved Reviewer quote through the configured Private Shelf reader, joined to its Book by source id", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "maginalia-reviewer-roundtrip-日本語-"));
    roots.push(base);
    const shelfRoot = path.join(base, "私有棚");
    await mkdir(path.join(shelfRoot, "books"), { recursive: true });
    await mkdir(path.join(shelfRoot, "annotations"), { recursive: true });
    await writeFile(path.join(shelfRoot, "library.json"), JSON.stringify({
      type: "library", version: "0.1", name: "私有棚", booksPath: "books", annotationsPath: "annotations",
    }), "utf8");
    const configurationPath = path.join(base, "shelf_location.yml");
    const registry = new ShelfLocationRegistry(configurationPath);
    await registry.initializeEmpty();
    const owner = {};
    const service = new LibraryService();
    const configured = new ConfiguredPrivateShelf(registry, service);
    const bound = await configured.configureAndOpen(owner, shelfRoot);
    expect(bound).toMatchObject({ kind: "private-shelf" });

    const synchronize = async (root: string): Promise<ReviewerShelfSyncResult> => {
      const result = await materializeReviewerRecords(root, [{
        annotationId: ANNOTATION_ID,
        reviewState: "APPROVED",
        packageId: "capkg:01ARZ3NDEKTSV4RRFFQ69G5FAV",
        sourceKind: "book",
        getDate: "202602011230",
        isbn13: ISBN,
        title: "日本語の書名",
        authors: ["著者名"],
        publisher: "出版社",
        year: 2024,
        quote: "承認された日本語の引用",
        pageLabel: "12",
        comment: "memo",
      }], LOOKUP);
      return {
        kind: "completed",
        materialized: result.materialized,
        unchanged: result.unchanged,
        pending: result.pending.length,
        pendingRecords: result.pending,
        conflicts: result.conflicts,
        failed: 0,
      };
    };

    // The approval hook materializes into the configured root, then reloads the same snapshot the renderer reads.
    const outcome = await materializeApprovedReviewerRecords(owner, configured, synchronize);
    expect(outcome).toMatchObject({ materialized: 1, conflicts: 0, pending: 0 });

    const active = await configured.getActive(owner);
    if (active.kind !== "private-shelf") throw new Error("Expected the configured Private Shelf");
    expect(active.records).toHaveLength(1);
    const [record] = active.records;
    expect(record).toMatchObject({ quote: "承認された日本語の引用", page: 12 });
    const book = active.entities.books.find((candidate) => candidate.id === record!.sourceId);
    expect(book).toMatchObject({ isbn13: ISBN, title: "日本語の書名" });
    expect(active.entities.annotations[0]).toMatchObject({
      source: { id: book!.id },
      deviceMetadata: { maginaliaReviewer: { annotationId: ANNOTATION_ID } },
    });

    // The renderer-facing reader entry point returns the same record.
    const records = service.getRecordsForOwner(owner, active.library.libraryId);
    expect(records).toMatchObject({ kind: "records", records: [{ quote: "承認された日本語の引用", page: 12 }] });
  });
});
