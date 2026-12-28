/**
 * Direct correction of a Shelf quotation that has no Reviewer record (SHC-07): what the Collector sent
 * from a Web page and what the writer added in the Desktop exist only on the Shelf, so the Shelf record
 * itself is corrected. A quotation that came through the Reviewer is refused here: the Reviewer is its
 * source and a change made on the Shelf would never go back (REV-58).
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { ShelfAnnotation, ShelfAnnotationV04 } from "@maginalia/format" with { "resolution-mode": "import" };
import { replaceShelfAnnotationUnderJournal } from "./shelf-annotation-replace.js";
import {
  ShelfWriteCoordinationError,
  assertShelfWriteLayoutCurrent,
  inspectShelfWriteJournal
} from "./shelf-write-coordination.js";
import { withNativeShelfWriteSection } from "./shelf-native-write-lock.js";
import { listShelfRecordFiles, resolveShelfDirectories, serializeShelfRecord } from "./shelf-write-core.js";

export interface ShelfQuoteText {
  readonly quote: string;
  /** Absent when the source has no page. */
  readonly page?: number;
  readonly memo: string;
}

export type CorrectableShelfQuote =
  | { readonly kind: "shelf"; readonly annotationId: string; readonly revision: string; readonly text: ShelfQuoteText }
  | { readonly kind: "reviewer"; readonly reviewerAnnotationId: string }
  | { readonly kind: "not-found" | "ambiguous" | "old-format" };

export type ShelfQuoteCorrectionState = "corrected" | "unchanged" | "changed-elsewhere" | "not-correctable";

interface StoredAnnotation {
  readonly filename: string;
  readonly sha256: string;
  readonly annotation: ShelfAnnotation;
}

function reviewerIdOf(annotation: ShelfAnnotation): string | undefined {
  const marker = (annotation.deviceMetadata as Record<string, unknown> | undefined)?.maginaliaReviewer;
  if (marker === null || typeof marker !== "object") return undefined;
  const id = (marker as Record<string, unknown>).annotationId;
  return typeof id === "string" ? id : undefined;
}

/** `quoteId` is what a manuscript's quote-ref carries: an `ann:` ID or a Reviewer annotation ID. */
async function findAnnotations(shelfRoot: string, quoteId: string): Promise<readonly StoredAnnotation[]> {
  const format = await import("@maginalia/format");
  const resolution = await resolveShelfDirectories(shelfRoot);
  if (resolution.kind !== "ok") throw new ShelfWriteCoordinationError("shelf-write-layout-invalid", "The Private Shelf layout is unavailable.");
  const directory = resolution.directories.annotationsDirectory;
  const canonical: StoredAnnotation[] = [];
  const aliased: StoredAnnotation[] = [];
  for (const filename of await listShelfRecordFiles(directory, directory)) {
    try {
      const bytes = await readFile(filename);
      const parsed = format.parseShelfEntity("annotation", bytes.toString("utf8"));
      if (!parsed.valid) continue;
      const stored = { filename, sha256: createHash("sha256").update(bytes).digest("hex"), annotation: parsed.value };
      if (parsed.value.id === quoteId) canonical.push(stored);
      else if (reviewerIdOf(parsed.value) === quoteId) aliased.push(stored);
    } catch { /* An unreadable record is never corrected. */ }
  }
  return canonical.length > 0 ? canonical : aliased;
}

/** A Collector quote keeps its note in `comment`, every other writer in `privateMemo`. */
function memoField(annotation: ShelfAnnotationV04): "privateMemo" | "comment" {
  return annotation.privateMemo === undefined && annotation.comment !== undefined ? "comment" : "privateMemo";
}

function textOf(annotation: ShelfAnnotationV04): ShelfQuoteText {
  return {
    quote: annotation.quote,
    ...(annotation.location?.page === undefined ? {} : { page: annotation.location.page }),
    memo: annotation[memoField(annotation)] ?? ""
  };
}

function classify(found: readonly StoredAnnotation[]): CorrectableShelfQuote {
  if (found.length === 0) return { kind: "not-found" };
  if (found.length > 1) return { kind: "ambiguous" };
  const { annotation, filename, sha256 } = found[0]!;
  const reviewerAnnotationId = reviewerIdOf(annotation);
  if (reviewerAnnotationId !== undefined) return { kind: "reviewer", reviewerAnnotationId };
  if (annotation.version !== "0.4" || !filename.toLowerCase().endsWith(".json")) return { kind: "old-format" };
  return { kind: "shelf", annotationId: annotation.id, revision: sha256, text: textOf(annotation) };
}

export async function readCorrectableShelfQuote(shelfRoot: string, quoteId: string): Promise<CorrectableShelfQuote> {
  return classify(await findAnnotations(shelfRoot, quoteId));
}

function correctedAnnotation(annotation: ShelfAnnotationV04, text: ShelfQuoteText): Record<string, unknown> {
  const field = memoField(annotation);
  const next: Record<string, unknown> = { ...annotation, quote: text.quote };
  const { page: _page, ...place } = annotation.location ?? {};
  const location = text.page === undefined ? place : { ...place, page: text.page };
  if (Object.keys(location).length === 0) delete next.location;
  else next.location = location;
  if (text.memo.length === 0) delete next[field];
  else next[field] = text.memo;
  return next;
}

/**
 * Write a corrected text. `revision` is the file the writer saw in the dialog: when the record changed
 * since, nothing is written. The annotation ID stays, so every manuscript that uses it follows.
 */
export async function correctShelfQuote(request: {
  readonly shelfRoot: string;
  readonly expectedShelfId: string;
  readonly coordinationRoot: string;
  readonly annotationId: string;
  readonly revision: string;
  readonly text: ShelfQuoteText;
}): Promise<ShelfQuoteCorrectionState> {
  const target = {
    shelfRoot: request.shelfRoot, expectedShelfId: request.expectedShelfId, coordinationRoot: request.coordinationRoot
  };
  return withNativeShelfWriteSection(target, [], {}, async (section) => {
    const found = await findAnnotations(section.layout.root, request.annotationId);
    const current = classify(found);
    if (current.kind !== "shelf") return "not-correctable";
    if (current.revision !== request.revision) return "changed-elsewhere";
    const stored = found[0]!;
    const format = await import("@maginalia/format");
    const validation = format.validateShelfEntity(
      "annotation", correctedAnnotation(stored.annotation as ShelfAnnotationV04, request.text)
    );
    if (!validation.valid) throw new ShelfWriteCoordinationError("shelf-write-invalid-request", "The corrected Annotation is not Shelf v0.4 valid.");
    if (JSON.stringify(validation.value) === JSON.stringify(stored.annotation)) return "unchanged";

    const journals = (await inspectShelfWriteJournal(target))
      .map((entry) => entry.record)
      .filter((record) => record.annotationId === request.annotationId && record.state !== "aborted");
    if (journals.length > 1) return "not-correctable";
    const record = journals[0];
    const replaced = await replaceShelfAnnotationUnderJournal({
      filename: stored.filename,
      expectedSha256: stored.sha256,
      contents: Buffer.from(serializeShelfRecord(validation.value), "utf8"),
      guard: async () => {
        await section.lease.assertHeld();
        await assertShelfWriteLayoutCurrent(section.layout);
      },
      ...(record === undefined ? {} : { journal: { record, ...target } })
    });
    if (replaced.state === "replaced") return "corrected";
    return replaced.state === "same" ? "unchanged" : "changed-elsewhere";
  });
}
