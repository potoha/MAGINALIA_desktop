/**
 * Main-process-only, conflict-safe Reviewer -> Private Shelf v0.4 writer.
 *
 * The publication primitives (path safety, no-replace writes, Book matching)
 * are owned by `shelf-write-core`; this module only holds Reviewer policy.
 */
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import * as path from "node:path";
import type {
  ShelfAnnotation,
  ShelfAnnotationV04,
  ShelfBook,
  ShelfBookV04,
  ShelfSourceFileV04
} from "@maginalia/format" with { "resolution-mode": "import" };
import {
  createReviewerReconciliationCandidate,
  materializeReviewerReconciliationCandidate,
  provenanceValueDigest,
  reviewerCandidateDigests,
  REVIEWER_SHELF_PROVENANCE_VERSION,
  type ApprovedReviewerRecord,
  type OpenBdBookMetadata,
  type ReviewerReconciliationCandidate,
  type ReviewerReconciliationPending
} from "./reviewer-shelf-reconciliation";
import {
  ensureShelfDirectory,
  isInsideDirectory,
  listShelfRecordFiles,
  matchShelfBook,
  publishShelfFileNoReplace,
  readExistingShelfBookEntries,
  replaceShelfFileIfUnchanged,
  resolveShelfDirectories,
  serializeShelfRecord,
  shelfBookFilename,
  shelfRecordFilename,
  type ShelfBookFileEntry
} from "./shelf-write-core.js";
import {
  SHELF_REVIEWER_ENRICHMENT_MAX_BYTES,
  ShelfWriteCoordinationError,
  commitShelfRecordTransaction,
  readShelfWriteJournalRecord,
  assertShelfWriteLayoutCurrent,
  type ShelfRecordWritePlan,
  type ShelfReviewerEnrichmentSnapshot,
  type ShelfWriteJournalRecord
} from "./shelf-write-coordination.js";
import { replaceShelfAnnotationUnderJournal, type ReplaceShelfAnnotationOptions } from "./shelf-annotation-replace.js";
import {
  clearShelfWriterRecoveryState,
  withNativeShelfWriteSection,
  writeShelfWriterRecoveryState,
  type NativeShelfWriteSectionContext
} from "./shelf-native-write-lock.js";

type FormatCore = typeof import("@maginalia/format", { with: { "resolution-mode": "import" } });
let formatCorePromise: Promise<FormatCore> | undefined;
function loadFormatCore(): Promise<FormatCore> {
  formatCorePromise ??= import("@maginalia/format");
  return formatCorePromise;
}

export interface ReviewerShelfMetadataLookup {
  (isbn13: string): Promise<
    | { readonly status: "ok"; readonly metadata: OpenBdBookMetadata }
    | { readonly status: string }
  >;
}

export interface MaterializationResult {
  readonly materialized: number;
  readonly unchanged: number;
  readonly pending: readonly ReviewerReconciliationPending[];
  /** Includes `supplementConflicts`. */
  readonly conflicts: number;
  /** Provisional (derived) annotations updated with a supplement or re-supplemented (REV-48). */
  readonly supplemented?: number;
  /** Supplements not applied because a shared/reused Book disagrees or cannot be updated (REV-49). */
  readonly supplementConflicts?: number;
  /** Annotations whose text was corrected in the Reviewer and is now on the Shelf (REV-58). */
  readonly corrected?: number;
}

interface AliasEntry {
  digest: string;
  version?: number;
  /** `deviceMetadata.maginaliaReviewer.provenance` of the stored annotation, if any. */
  provenance?: string;
  stableDigest?: string;
  /** A later correction replaced the text of the original write (REV-58). */
  corrected?: boolean;
  /** Hash of the `source.kind` / `get.date` the marker's writer put into the annotation. */
  valueDigest?: string;
}

interface AnnotationFileEntry {
  readonly filename: string;
  sha256: string;
  annotation: ShelfAnnotation;
}

interface ShelfAnnotationIndex {
  readonly aliases: Map<string, AliasEntry[]>;
  /** Reviewer annotationId -> the Shelf files carrying it. */
  readonly files: Map<string, AnnotationFileEntry[]>;
  /** Every readable annotation's Book reference, used to decide whether a Book is exclusively provisional. */
  readonly refs: {
    readonly annotationId?: string;
    readonly bookId?: string;
    readonly packageId?: string;
    readonly provisional: boolean;
  }[];
  /** False when any record file could not be read or validated: sharing can then not be ruled out. */
  complete: boolean;
}

function isProvisionalMark(value: string | undefined): boolean {
  return value === "derived" || value === "supplemented";
}

function reviewerAlias(annotation: ShelfAnnotation): { readonly annotationId: string; readonly digest: string; readonly version?: number; readonly provenance?: string; readonly stableDigest?: string; readonly valueDigest?: string; readonly corrected?: boolean; readonly packageId?: string } | undefined {
  const metadata = annotation.deviceMetadata;
  if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) return undefined;
  const provenance = (metadata as Record<string, unknown>).maginaliaReviewer;
  if (provenance === null || typeof provenance !== "object" || Array.isArray(provenance)) return undefined;
  const value = provenance as Record<string, unknown>;
  return typeof value.annotationId === "string" && typeof value.digest === "string"
    ? {
        annotationId: value.annotationId,
        digest: value.digest,
        ...(typeof value.version === "number" ? { version: value.version } : {}),
        ...(typeof value.provenance === "string" ? { provenance: value.provenance } : {}),
        ...(typeof value.stableDigest === "string" ? { stableDigest: value.stableDigest } : {}),
        ...(typeof value.valueDigest === "string" ? { valueDigest: value.valueDigest } : {}),
        ...(value.corrected === true ? { corrected: true } : {}),
        ...(typeof value.packageId === "string" ? { packageId: value.packageId } : {})
      }
    : undefined;
}

async function existingAliases(directory: string, format: FormatCore): Promise<ShelfAnnotationIndex> {
  const index: ShelfAnnotationIndex = { aliases: new Map(), files: new Map(), refs: [], complete: true };
  for (const filename of await listShelfRecordFiles(directory, directory)) {
    try {
      const bytes = await readFile(filename);
      const validated = format.parseShelfEntity("annotation", bytes.toString("utf8"));
      if (!validated.valid) { index.complete = false; continue; }
      const alias = reviewerAlias(validated.value);
      const sourceId = (validated.value as { source?: { id?: unknown } }).source?.id;
      index.refs.push({
        ...(alias === undefined ? {} : { annotationId: alias.annotationId }),
        ...(typeof sourceId === "string" ? { bookId: sourceId } : {}),
        ...(alias?.packageId === undefined ? {} : { packageId: alias.packageId }),
        provisional: isProvisionalMark(alias?.provenance)
      });
      if (!alias) continue;
      const matches = index.aliases.get(alias.annotationId) ?? [];
      matches.push({
        digest: alias.digest,
        version: alias.version,
        ...(alias.provenance === undefined ? {} : { provenance: alias.provenance }),
        ...(alias.stableDigest === undefined ? {} : { stableDigest: alias.stableDigest }),
        ...(alias.valueDigest === undefined ? {} : { valueDigest: alias.valueDigest }),
        ...(alias.corrected === true ? { corrected: true } : {})
      });
      index.aliases.set(alias.annotationId, matches);
      const files = index.files.get(alias.annotationId) ?? [];
      files.push({ filename, sha256: createHash("sha256").update(bytes).digest("hex"), annotation: validated.value });
      index.files.set(alias.annotationId, files);
    } catch { index.complete = false; /* Invalid user data is never adopted or rewritten. */ }
  }
  return index;
}

type SupplementOutcome = "not-applicable" | "supplemented" | "unchanged" | "conflict" | "supplement-conflict";

interface SupplementContext {
  readonly index: ShelfAnnotationIndex;
  readonly annotationsDirectory: string;
  readonly bookEntries: ShelfBookFileEntry[];
  /** False when a Book file could not be read: duplicates cannot be ruled out. */
  readonly booksComplete: boolean;
  readonly books: ShelfBookV04[];
  readonly format: FormatCore;
  /** Every approved record of this sync (siblings are validated against them). */
  readonly records: readonly ApprovedReviewerRecord[];
  /** The committed journal of the original write, present only under native coordination. */
  readonly journal?: ShelfWriteJournalRecord;
  readonly native?: {
    readonly coordination: ReviewerShelfWriteCoordination;
    readonly section: NativeShelfWriteSectionContext;
    readonly requestId: string;
  };
}

/** Same protection as a native write: lease still held and the Shelf layout unchanged. */
async function guardNativeWrite(context: SupplementContext): Promise<void> {
  if (context.native === undefined) return;
  await context.native.section.lease.assertHeld();
  await assertShelfWriteLayoutCurrent(context.native.section.layout);
}

function journalWritable(journal: ShelfWriteJournalRecord | undefined): boolean {
  return journal !== undefined && journal.version === 2 && journal.state === "committed";
}

function journalOption(context: SupplementContext): Pick<ReplaceShelfAnnotationOptions, "journal"> {
  const { native, journal } = context;
  return native === undefined || journal === undefined ? {} : {
    journal: {
      record: journal,
      shelfRoot: native.section.layout.root,
      expectedShelfId: native.coordination.expectedShelfId,
      coordinationRoot: native.coordination.coordinationRoot
    }
  };
}

/** Whether the stored annotation may still be updated from `candidate` (REV-50 and the value check). */
function annotationUpdatable(
  candidate: ReviewerReconciliationCandidate,
  alias: AliasEntry,
  file: AnnotationFileEntry
): "yes" | "no" | "values-changed" {
  const supplementing = candidate.provenanceSupplemented === true;
  if (alias.version !== REVIEWER_SHELF_PROVENANCE_VERSION || !isProvisionalMark(alias.provenance)) return "no";
  // A supplemented record is never downgraded to a derived one.
  if (alias.provenance === "supplemented" && !supplementing) return "no";
  if (alias.stableDigest === undefined || alias.stableDigest !== candidate.stableDigest) return "no";
  const annotation = file.annotation;
  if (annotation.version !== "0.4" || !file.filename.toLowerCase().endsWith(".json")) return "no";
  // The two fields must still be what the previous writer put there; otherwise the user changed them.
  if (alias.valueDigest === undefined
    || provenanceValueDigest(annotation.source.kind, annotation.get.date) !== alias.valueDigest) return "values-changed";
  return "yes";
}

/**
 * Apply a provenance supplement (REV-48..51) to the provisional annotation stored for `candidate`.
 *
 * Safe-side rules (when in doubt, do not rewrite):
 * - Only an annotation whose stored `stableDigest` equals the candidate's is touched (REV-50), and
 *   only while `source.kind` / `get.date` still hash to what the writer stored (`valueDigest`).
 * - Only those fields and the Reviewer marker are rewritten; every other user edit is preserved.
 * - The Book is rewritten only when it was created by the original write (journal says not reused),
 *   still has the provisional values, the Shelf scan was complete, and every annotation referencing
 *   it (re-scanned now) belongs to the same package and can be updated in this same sync (REV-49).
 *   Otherwise the Book stays; a kind disagreement is then a `supplement-conflict`.
 * - Order: journal, Book, annotation (see `replaceShelfAnnotationUnderJournal`). A refusal or I/O
 *   failure is a per-record conflict; only a lost lease/layout stops the sync. An interrupted attempt
 *   is redone by the next sync from the journal's current value (REV-51). Under native coordination a missing or non-committed v2 journal is a conflict.
 */
async function applyProvenanceSupplement(
  candidate: ReviewerReconciliationCandidate,
  prior: readonly AliasEntry[],
  context: SupplementContext
): Promise<SupplementOutcome> {
  const { index, bookEntries, books, format } = context;
  const supplementing = candidate.provenanceSupplemented === true;
  if ((!supplementing && candidate.provenanceDerived !== true) || candidate.stableDigest === undefined) return "not-applicable";
  if (prior.length !== 1) return "not-applicable";
  const alias = prior[0]!;
  // A supplement equal to the provisional value still turns the mark into "supplemented".
  const markOnly = supplementing && alias.provenance === "derived" && alias.digest === candidate.digest;
  if (alias.digest === candidate.digest && !markOnly) return "not-applicable";
  const files = index.files.get(candidate.reviewerAnnotationId);
  if (files?.length !== 1) return "not-applicable";
  const file = files[0]!;
  const updatable = annotationUpdatable(candidate, alias, file);
  if (updatable === "no") return "not-applicable";
  if (updatable === "values-changed") return "supplement-conflict";
  const annotation = file.annotation;
  if (annotation.version !== "0.4") return "not-applicable";

  const matching = bookEntries.filter((entry) => entry.book.id === annotation.source.id);
  if (matching.length !== 1) return "supplement-conflict"; // missing or duplicated Book id
  const bookEntry = matching[0]!;
  const bookIndex = bookEntries.indexOf(bookEntry);
  const journal = context.journal;

  let nextBook: ShelfBookV04 = bookEntry.book;
  if (bookEntry.book.source.kind !== candidate.sourceKind || bookEntry.book.get.date !== candidate.getDate) {
    const rewriteAllowed = context.native !== undefined
      && journal !== undefined
      && journal.version === 2
      && journal.state === "committed"
      && !journal.bookReused
      && journal.bookId === bookEntry.book.id
      && context.booksComplete
      && bookEntry.filename.toLowerCase().endsWith(".json")
      && provenanceValueDigest(bookEntry.book.source.kind, bookEntry.book.get.date) === alias.valueDigest
      && await bookOnlyUsedByUpdatableSiblings(candidate, bookEntry.book.id, context);
    if (rewriteAllowed) {
      nextBook = {
        ...bookEntry.book,
        source: { ...bookEntry.book.source, kind: candidate.sourceKind },
        get: { ...bookEntry.book.get, date: candidate.getDate }
      };
    } else if (bookEntry.book.source.kind !== candidate.sourceKind) {
      return "supplement-conflict";
    }
  }
  const bookValidation = format.validateShelfEntity("book", nextBook);
  if (!bookValidation.valid) return "supplement-conflict";

  const metadata = annotation.deviceMetadata as Record<string, unknown>;
  const marker = metadata.maginaliaReviewer as Record<string, unknown>;
  const nextAnnotation = {
    ...annotation,
    source: { ...annotation.source, kind: nextBook.source.kind },
    get: { ...annotation.get, date: candidate.getDate },
    deviceMetadata: {
      ...metadata,
      maginaliaReviewer: {
        ...marker,
        digest: candidate.digest,
        provenance: supplementing ? "supplemented" : "derived",
        derivedFields: ["sourceKind", "getDate"],
        stableDigest: candidate.stableDigest,
        valueDigest: provenanceValueDigest(nextBook.source.kind, candidate.getDate)
      }
    }
  };
  const annotationValidation = format.validateShelfEntity("annotation", nextAnnotation);
  if (!annotationValidation.valid) return "supplement-conflict";

  if (context.native !== undefined && !journalWritable(journal)) return "conflict";
  const replaced = await replaceShelfAnnotationUnderJournal({
    filename: file.filename,
    expectedSha256: file.sha256,
    contents: Buffer.from(serializeShelfRecord(annotationValidation.value), "utf8"),
    guard: () => guardNativeWrite(context),
    ...journalOption(context),
    beforeReplace: async () => {
      if (nextBook === bookEntry.book) return true;
      await guardNativeWrite(context);
      const contents = Buffer.from(serializeShelfRecord(bookValidation.value), "utf8");
      if (await replaceShelfFileIfUnchanged(bookEntry.filename, bookEntry.sha256, contents) === "conflict") return false;
      const replacement: ShelfBookFileEntry = {
        filename: bookEntry.filename,
        sha256: createHash("sha256").update(contents).digest("hex"),
        book: bookValidation.value as ShelfBookV04
      };
      bookEntries[bookIndex] = replacement;
      const listed = books.findIndex((book) => book.id === replacement.book.id);
      if (listed >= 0) books[listed] = replacement.book;
      return true;
    }
  });
  if (replaced.state === "refused") return "supplement-conflict";
  if (replaced.state !== "replaced" && replaced.state !== "same") return "conflict";
  file.sha256 = replaced.sha256;
  file.annotation = annotationValidation.value as ShelfAnnotation;
  alias.digest = candidate.digest;
  alias.provenance = supplementing ? "supplemented" : "derived";
  alias.stableDigest = candidate.stableDigest;
  alias.valueDigest = provenanceValueDigest(nextBook.source.kind, candidate.getDate);
  return replaced.state === "same" ? "unchanged" : "supplemented";
}

interface ReviewerText {
  readonly quote: string;
  readonly pageLabel: string;
  readonly comment: string;
}

function shelfReviewerText(annotation: ShelfAnnotationV04): ReviewerText {
  return {
    quote: annotation.quote,
    pageLabel: annotation.location?.page === undefined ? "" : String(annotation.location.page),
    comment: annotation.privateMemo ?? ""
  };
}

function sameReviewerText(left: ReviewerText, right: ReviewerText): boolean {
  return left.quote === right.quote && left.pageLabel === right.pageLabel && left.comment === right.comment;
}

/**
 * The text the previous write took from the Reviewer. It is not stored, only its digest is, so each
 * field is tried with the Shelf's current value and with the Reviewer's current value: a field that
 * only one side changed is always found, and a field both sides changed never matches.
 */
function lastWrittenText(
  candidate: ReviewerReconciliationCandidate,
  incoming: ReviewerText,
  shelf: ReviewerText,
  alias: AliasEntry
): { readonly text: ReviewerText; readonly sameProvenance: boolean } | undefined {
  const bases: ReviewerText[] = [];
  for (const quote of new Set([shelf.quote, incoming.quote])) {
    for (const pageLabel of new Set([shelf.pageLabel, incoming.pageLabel])) {
      for (const comment of new Set([shelf.comment, incoming.comment])) bases.push({ quote, pageLabel, comment });
    }
  }
  for (const text of bases) {
    if (reviewerCandidateDigests(candidate, text).digest === alias.digest) return { text, sameProvenance: true };
  }
  if (!isProvisionalMark(alias.provenance) || alias.stableDigest === undefined || candidate.stableDigest === undefined) return undefined;
  for (const text of bases) {
    if (reviewerCandidateDigests(candidate, text).stableDigest === alias.stableDigest) return { text, sameProvenance: false };
  }
  return undefined;
}

/** Everything the digest covers is already on the Shelf, so accepting the Reviewer record changes no text. */
function shelfAlreadyHasCandidate(candidate: ReviewerReconciliationCandidate, annotation: ShelfAnnotationV04): boolean {
  const hashes = (files: readonly ShelfSourceFileV04[] | undefined): string =>
    (files ?? []).map((file) => `${file.mediaType}:${file.sha256}`).sort().join("\n");
  return annotation.isbn13 === candidate.isbn13
    && annotation.url === candidate.url
    && annotation.source.kind === candidate.sourceKind
    && annotation.get.date === candidate.getDate
    && hashes(annotation.source.files) === hashes(candidate.sourceFiles);
}

/**
 * Bring a quotation corrected in the Reviewer to the Shelf annotation it already has (REV-58).
 *
 * The Reviewer is the source and the Shelf never writes back. Quote, page and comment are merged per
 * field against the text of the previous write: a field changed only in the Reviewer is overwritten,
 * a field changed only on the Shelf is kept, and a field changed differently on both sides stops the
 * whole correction with nothing written. The annotation ID, and so every reference in a manuscript,
 * stays the same.
 */
async function applyReviewerCorrection(
  candidate: ReviewerReconciliationCandidate,
  prior: readonly AliasEntry[],
  context: SupplementContext
): Promise<"not-applicable" | "corrected" | "conflict"> {
  const files = context.index.files.get(candidate.reviewerAnnotationId);
  if (prior.length !== 1 || files?.length !== 1) return "not-applicable";
  const alias = prior[0]!;
  const file = files[0]!;
  const annotation = file.annotation;
  if (alias.version !== REVIEWER_SHELF_PROVENANCE_VERSION
    || alias.digest === candidate.digest
    || annotation.version !== "0.4"
    || !file.filename.toLowerCase().endsWith(".json")) return "not-applicable";

  const incoming: ReviewerText = {
    quote: candidate.quote, pageLabel: candidate.pageLabel, comment: candidate.privateMemo ?? ""
  };
  const shelf = shelfReviewerText(annotation);
  const base = lastWrittenText(candidate, incoming, shelf, alias);
  let next: ReviewerText;
  let digest = candidate.digest;
  if (base === undefined) {
    if (!sameReviewerText(shelf, incoming) || !shelfAlreadyHasCandidate(candidate, annotation)) return "not-applicable";
    next = shelf;
  } else {
    // Only the acquisition values changed: that is the provenance supplement's job.
    if (sameReviewerText(base.text, incoming)) return "not-applicable";
    next = {
      quote: base.text.quote === incoming.quote ? shelf.quote : incoming.quote,
      pageLabel: base.text.pageLabel === incoming.pageLabel ? shelf.pageLabel : incoming.pageLabel,
      comment: base.text.comment === incoming.comment ? shelf.comment : incoming.comment
    };
    // The text moves now; a changed kind or date is left for the supplement, which sees this digest.
    if (!base.sameProvenance) {
      digest = reviewerCandidateDigests(
        { ...candidate, sourceKind: annotation.source.kind, getDate: annotation.get.date }, incoming
      ).digest;
    }
  }

  const metadata = annotation.deviceMetadata as Record<string, unknown>;
  const { privateMemo: _memo, ...withoutMemo } = annotation;
  const validation = context.format.validateShelfEntity("annotation", {
    ...(next.comment === "" && shelf.comment !== "" ? withoutMemo : annotation),
    quote: next.quote,
    ...(next.pageLabel === shelf.pageLabel ? {} : { location: { ...annotation.location, page: Number(next.pageLabel) } }),
    ...(next.comment === "" || next.comment === shelf.comment ? {} : { privateMemo: next.comment }),
    deviceMetadata: {
      ...metadata,
      maginaliaReviewer: {
        ...(metadata.maginaliaReviewer as Record<string, unknown>),
        digest,
        ...(alias.stableDigest === undefined || candidate.stableDigest === undefined
          ? {}
          : { stableDigest: candidate.stableDigest }),
        corrected: true
      }
    }
  });
  if (!validation.valid) return "conflict";
  if (context.journal !== undefined && !journalWritable(context.journal)) return "conflict";
  const replaced = await replaceShelfAnnotationUnderJournal({
    filename: file.filename,
    expectedSha256: file.sha256,
    contents: Buffer.from(serializeShelfRecord(validation.value), "utf8"),
    guard: () => guardNativeWrite(context),
    ...journalOption(context)
  });
  if (replaced.state !== "replaced" && replaced.state !== "same") return "conflict";
  file.sha256 = replaced.sha256;
  file.annotation = validation.value as ShelfAnnotation;
  alias.digest = digest;
  alias.corrected = true;
  if (alias.stableDigest !== undefined && candidate.stableDigest !== undefined) alias.stableDigest = candidate.stableDigest;
  return "corrected";
}

/**
 * Re-scan the annotations now and confirm that every annotation referencing `bookId` is a
 * provisional one of this package that this same sync can (or already did) bring to the target.
 */
async function bookOnlyUsedByUpdatableSiblings(
  candidate: ReviewerReconciliationCandidate,
  bookId: string,
  context: SupplementContext
): Promise<boolean> {
  const fresh = await existingAliases(context.annotationsDirectory, context.format);
  if (!fresh.complete) return false;
  const supplementing = candidate.provenanceSupplemented === true;
  for (const ref of fresh.refs.filter((entry) => entry.bookId === bookId)) {
    if (!ref.provisional || ref.packageId !== candidate.packageId || ref.annotationId === undefined) return false;
    const aliases = fresh.aliases.get(ref.annotationId);
    const files = fresh.files.get(ref.annotationId);
    if (aliases?.length !== 1 || files?.length !== 1) return false;
    const record = context.records.find((item) => item.annotationId === ref.annotationId);
    if (record === undefined
      || record.sourceKind !== candidate.sourceKind
      || record.getDate !== candidate.getDate
      || (supplementing && record.provenanceSupplemented !== true)
      || (!supplementing && record.provenanceDerived !== true)) return false;
    const sibling = await createReviewerReconciliationCandidate(record);
    if (sibling.kind !== "candidate" || sibling.packageId !== candidate.packageId) return false;
    if (aliases[0]!.digest === sibling.digest) continue; // already at the target
    if (annotationUpdatable(sibling, aliases[0]!, files[0]!) !== "yes") return false;
  }
  return true;
}

function sourceFolderKey(candidate: ReviewerReconciliationCandidate): string {
  const identity = candidate.canonicalSourceAssets
    .map(({ file }) => `${file.mediaType}:${file.sha256}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(identity || `${candidate.packageId}:${candidate.sourceKind}`, "utf8").digest("hex");
}

function snapshotOpenBdMetadata(metadata: OpenBdBookMetadata): ShelfReviewerEnrichmentSnapshot {
  if (typeof metadata.isbn13 !== "string" || !/^[0-9]{13}$/u.test(metadata.isbn13)
    || typeof metadata.title !== "string"
    || !Array.isArray(metadata.authors)
    || !metadata.authors.every((author) => typeof author === "string")) {
    return Object.freeze({ kind: "none" });
  }
  const normalized = Object.freeze({
    isbn13: metadata.isbn13,
    title: metadata.title,
    authors: Object.freeze([...metadata.authors]),
    ...(typeof metadata.publisher === "string" ? { publisher: metadata.publisher } : {}),
    ...(typeof metadata.year === "number" && Number.isSafeInteger(metadata.year) && metadata.year >= 0
      ? { year: metadata.year }
      : {})
  });
  if (metadata.authors.length > 128
    || Buffer.byteLength(metadata.title, "utf8") > SHELF_REVIEWER_ENRICHMENT_MAX_BYTES
    || metadata.authors.some((author) => Buffer.byteLength(author, "utf8") > SHELF_REVIEWER_ENRICHMENT_MAX_BYTES)
    || (normalized.publisher !== undefined
      && Buffer.byteLength(normalized.publisher, "utf8") > SHELF_REVIEWER_ENRICHMENT_MAX_BYTES)
    || Buffer.byteLength(JSON.stringify(normalized), "utf8") > SHELF_REVIEWER_ENRICHMENT_MAX_BYTES) {
    // OpenBD enrichment is optional. If it cannot fit in the shared request
    // journal, preserve the approved Reviewer record and commit without the
    // optional provider fields rather than introducing a new write-size limit.
    return Object.freeze({ kind: "none" });
  }
  return Object.freeze({ kind: "openbd", metadata: normalized });
}

/** Hash the exact opaque Reviewer identity into the bounded shared-journal keyspace. */
function reviewerRequestId(annotationId: string): string {
  const digest = createHash("sha256").update(annotationId, "utf8").digest("hex");
  // Windows forbids ':' in file names, and request IDs are used as journal names.
  return `reviewer-${digest}`;
}

function legacyReviewerDigest(record: ApprovedReviewerRecord): string | undefined {
  if (record.reviewState !== "APPROVED"
    || typeof record.annotationId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(record.annotationId)
    || typeof record.isbn13 !== "string"
    || !/^[0-9]{13}$/u.test(record.isbn13)
    || typeof record.quote !== "string"
    || typeof record.pageLabel !== "string"
    || typeof record.comment !== "string") return undefined;
  let sum = 0;
  for (let index = 0; index < 12; index += 1) sum += Number(record.isbn13[index]) * (index % 2 === 0 ? 1 : 3);
  if ((10 - sum % 10) % 10 !== Number(record.isbn13[12])) return undefined;
  const canonical = JSON.stringify({
    annotationId: record.annotationId,
    comment: record.comment,
    isbn13: record.isbn13,
    pageLabel: record.pageLabel,
    quote: record.quote,
    reviewState: record.reviewState
  });
  return `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}

function shelfRelativePath(value: string): string | null {
  if (value.length === 0 || value.includes("\\") || value.includes("\0")
    || value.startsWith("/") || /^[A-Za-z]:/u.test(value)) return null;
  const parts = value.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) return null;
  return value;
}

async function prepareBookAndFiles(
  root: string,
  candidate: ReviewerReconciliationCandidate,
  selectedBook: ShelfBookV04 | undefined,
  format: FormatCore
): Promise<{
  readonly book: ShelfBookV04;
  readonly files: readonly ShelfSourceFileV04[];
  readonly assets: ShelfRecordWritePlan["assets"];
} | null> {
  if (selectedBook !== undefined) {
    const existingFiles = selectedBook.source.files ?? [];
    const assets: { readonly relativePath: string; readonly bytes: Uint8Array }[] = [];
    if (candidate.canonicalSourceAssets.length > 0) {
      for (const asset of candidate.canonicalSourceAssets) {
        const existingFile = existingFiles.find((file) => file.sha256 === asset.file.sha256 && file.mediaType === asset.file.mediaType);
        if (existingFile === undefined) return null;
        const relative = shelfRelativePath(existingFile.path);
        if (relative === null) return null;
        const target = path.resolve(root, relative);
        if (!isInsideDirectory(root, target)) return null;
        const bytes = new Uint8Array(asset.bytes);
        if (createHash("sha256").update(bytes).digest("hex") !== asset.file.sha256) return null;
        assets.push(Object.freeze({ relativePath: relative, bytes }));
      }
    }
    return { book: selectedBook, files: Object.freeze([...existingFiles]), assets: Object.freeze(assets) };
  }

  const shelfFiles: ShelfSourceFileV04[] = [];
  const assets: { readonly relativePath: string; readonly bytes: Uint8Array }[] = [];
  for (const asset of candidate.canonicalSourceAssets) {
    const packagePath = shelfRelativePath(asset.file.path);
    if (packagePath === null) return null;
    const relative = `sources/${sourceFolderKey(candidate)}/${packagePath}`;
    const target = path.resolve(root, ...relative.split("/"));
    if (!isInsideDirectory(root, target)) return null;
    const bytes = new Uint8Array(asset.bytes);
    if (createHash("sha256").update(bytes).digest("hex") !== asset.file.sha256) return null;
    assets.push(Object.freeze({ relativePath: relative, bytes }));
    shelfFiles.push(Object.freeze({
      path: relative,
      mediaType: asset.file.mediaType,
      sha256: asset.file.sha256,
      ...(asset.file.originalName === undefined ? {} : { originalName: asset.file.originalName })
    }));
  }
  const book: ShelfBookV04 = Object.freeze({
    type: "book",
    version: "0.4",
    id: candidate.bookId,
    source: Object.freeze({
      kind: candidate.sourceKind,
      ...(shelfFiles.length === 0 ? {} : { files: Object.freeze(shelfFiles) })
    }),
    get: Object.freeze({ date: candidate.getDate }),
    ...(candidate.isbn13 === undefined ? {} : { isbn13: candidate.isbn13 }),
    ...(candidate.url === undefined ? {} : { url: candidate.url }),
    ...(candidate.title === undefined ? {} : { title: candidate.title }),
    ...(candidate.authors.length === 0 ? {} : { authors: Object.freeze([...candidate.authors]) }),
    ...(candidate.publisher === undefined ? {} : { publisher: candidate.publisher }),
    ...(candidate.year === undefined ? {} : { year: candidate.year }),
    ...(candidate.circleName === undefined ? {} : { circleName: candidate.circleName }),
    ...(candidate.eventName === undefined ? {} : { eventName: candidate.eventName })
  });
  const validated = format.validateShelfEntity("book", book);
  if (!validated.valid) return null;
  return {
    book: validated.value as ShelfBookV04,
    files: Object.freeze(shelfFiles),
    assets: Object.freeze(assets)
  };
}

function isVariantMismatch(error: unknown): boolean {
  return error instanceof ShelfWriteCoordinationError
    && (error.code === "shelf-write-request-mismatch" || error.code === "shelf-write-recovery-state-unavailable");
}

/**
 * Values to try for one record. A supplemented record whose write is still unfinished (journal
 * `staged`, or interrupted) may have been begun with the derived values the sidecar also reports, so
 * the original provisional write is tried first and completed; the supplement is then applied by the
 * next sync. If the journal was begun with the supplemented values, the second variant matches it.
 */
function recordVariants(
  record: ApprovedReviewerRecord,
  interrupted: ReadonlySet<string>,
  journals: ReadonlyMap<string, ShelfWriteJournalRecord | undefined>
): readonly ApprovedReviewerRecord[] {
  if (record.provenanceSupplemented !== true
    || typeof record.annotationId !== "string"
    || typeof record.derivedGetDate !== "string"
    || typeof record.derivedSourceKind !== "string") return [record];
  const requestId = reviewerRequestId(record.annotationId);
  const unfinished = interrupted.has(requestId) || journals.get(requestId)?.state === "staged";
  if (!unfinished) return [record];
  const { provenanceSupplemented: _supplemented, derivedSourceKind, derivedGetDate, ...rest } = record;
  return [
    { ...rest, sourceKind: derivedSourceKind, getDate: derivedGetDate, provenanceDerived: true },
    record
  ];
}

async function materializeUnlocked(
  shelfRoot: string,
  records: readonly ApprovedReviewerRecord[],
  lookupMetadata: ReviewerShelfMetadataLookup,
  nativeContext?: {
    readonly coordination: ReviewerShelfWriteCoordination;
    readonly section: NativeShelfWriteSectionContext;
  }
): Promise<MaterializationResult> {
  const format = await loadFormatCore();
  let root: string;
  try { root = await realpath(shelfRoot); } catch { throw new Error("The selected Private Shelf is unavailable."); }
  const resolution = await resolveShelfDirectories(root);
  if (resolution.kind !== "ok") {
    switch (resolution.kind) {
      case "library-unreadable": throw new Error("The selected Private Shelf has no readable library.json.");
      case "library-invalid": throw new Error("The selected Private Shelf library is invalid.");
      case "paths-invalid": throw new Error("The Private Shelf paths are invalid.");
      case "paths-unsafe": throw new Error("The Private Shelf paths are unavailable or unsafe.");
    }
  }
  const { booksDirectory, annotationsDirectory } = resolution.directories;

  const annotationIndex = await existingAliases(annotationsDirectory, format);
  const aliases = annotationIndex.aliases;
  const bookScan = { skipped: 0 };
  const bookEntries = await readExistingShelfBookEntries(booksDirectory, format, bookScan);
  const books = bookEntries.map((entry) => entry.book);
  const pending: ReviewerReconciliationPending[] = [];
  let materialized = 0;
  let unchanged = 0;
  let conflicts = 0;
  let supplemented = 0;
  let supplementConflicts = 0;
  const corrected = new Set<string>();
  let recoveryFile: string | undefined;

  const interrupted = new Set(nativeContext?.section.recoveryAssessment?.interruptedRequestIds ?? []);
  const orderedRecords = interrupted.size === 0
    ? records
    : [
        ...records.filter((record) => typeof record.annotationId === "string" && interrupted.has(reviewerRequestId(record.annotationId))),
        ...records.filter((record) => typeof record.annotationId !== "string" || !interrupted.has(reviewerRequestId(record.annotationId)))
      ];

  const journalByRequestId = new Map<string, ShelfWriteJournalRecord | undefined>();
  if (nativeContext !== undefined) {
    for (const record of orderedRecords) {
      if (typeof record.annotationId !== "string") continue;
      const requestId = reviewerRequestId(record.annotationId);
      if (journalByRequestId.has(requestId)) continue;
      const prior = aliases.get(record.annotationId);
      const recoveringThisRecord = interrupted.has(requestId);
      const legacyDigest = legacyReviewerDigest(record);
      const isUnchangedLegacyAlias = prior !== undefined
        && prior.length === 1
        && prior[0].version === 1
        && legacyDigest !== undefined
        && prior[0].digest === legacyDigest;
      if (isUnchangedLegacyAlias && !recoveringThisRecord) {
        journalByRequestId.set(requestId, undefined);
        continue;
      }
      const journal = await readShelfWriteJournalRecord({
        shelfRoot: root,
        expectedShelfId: nativeContext.coordination.expectedShelfId,
        coordinationRoot: nativeContext.coordination.coordinationRoot,
        requestId
      });
      if (journal !== undefined && journal.version !== 2) {
        throw new ShelfWriteCoordinationError(
          "shelf-write-recovery-state-unavailable",
          "A legacy Reviewer journal lacks the versioned metadata snapshot required for safe retry.",
          requestId
        );
      }
      journalByRequestId.set(requestId, journal);
    }
  }

  const updateContext = (journal: ShelfWriteJournalRecord | undefined, requestId: string | undefined): SupplementContext => ({
    index: annotationIndex,
    annotationsDirectory,
    bookEntries,
    booksComplete: bookScan.skipped === 0,
    books,
    format,
    records,
    ...(journal === undefined ? {} : { journal }),
    ...(nativeContext === undefined || requestId === undefined
      ? {}
      : { native: { coordination: nativeContext.coordination, section: nativeContext.section, requestId } })
  });
  // Corrected text goes first: a Book shared by several annotations is only supplemented while every
  // one of them still matches its Reviewer record (REV-49).
  for (const record of records) {
    const prior = typeof record.annotationId === "string" ? aliases.get(record.annotationId) : undefined;
    const stored = prior === undefined ? undefined : annotationIndex.files.get(record.annotationId)?.[0]?.annotation;
    if (prior === undefined || stored?.version !== "0.4" || sameReviewerText(shelfReviewerText(stored), record)) continue;
    const requestId = nativeContext === undefined ? undefined : reviewerRequestId(record.annotationId);
    const journal = requestId === undefined ? undefined : journalByRequestId.get(requestId);
    if ((requestId !== undefined && interrupted.has(requestId)) || journal?.state === "staged") continue;
    const candidate = await createReviewerReconciliationCandidate(record);
    if (candidate.kind !== "candidate") continue;
    // A conflict is reported by the main pass below, which meets the same record again.
    if (await applyReviewerCorrection(candidate, prior, updateContext(journal, requestId)) === "corrected") {
      corrected.add(record.annotationId);
    }
  }

  records: for (const originalRecord of orderedRecords) {
    const variants = recordVariants(originalRecord, interrupted, journalByRequestId);
    let firstVariantError: unknown;
    for (let variantIndex = 0; variantIndex < variants.length; variantIndex += 1) {
      const record = variants[variantIndex]!;
      try {
        const requestId = nativeContext !== undefined && typeof record.annotationId === "string"
          ? reviewerRequestId(record.annotationId)
          : undefined;
        const recoveringThisRecord = requestId !== undefined && interrupted.has(requestId);
        const prior = typeof record.annotationId === "string" ? aliases.get(record.annotationId) : undefined;
        const legacyDigest = legacyReviewerDigest(record);
        if (prior !== undefined
          && prior.length === 1
          && prior[0].version === 1
          && legacyDigest !== undefined
          && prior[0].digest === legacyDigest) {
          if (recoveringThisRecord) {
            throw new ShelfWriteCoordinationError(
              "shelf-write-recovery-state-unavailable",
              "An interrupted Reviewer write no longer has a resumable v0.4 source record.",
              requestId
            );
          }
          unchanged += 1;
          continue records;
        }
        const journal = requestId === undefined || nativeContext === undefined
          ? undefined
          : journalByRequestId.get(requestId);
        if (journal !== undefined && journal.version !== 2) {
          throw new ShelfWriteCoordinationError(
            "shelf-write-recovery-state-unavailable",
            "A legacy Reviewer journal lacks the versioned metadata snapshot required for safe retry.",
            requestId
          );
        }
        let enrichment: unknown;
        let reviewerEnrichment: ShelfReviewerEnrichmentSnapshot = Object.freeze({ kind: "none" });
        if (journal?.version === 2) {
          reviewerEnrichment = journal.reviewerEnrichment!;
          if (reviewerEnrichment.kind === "openbd") enrichment = reviewerEnrichment.metadata;
        } else if (record.isbn13 && (!record.title || !record.authors || record.authors.length === 0)) {
          let lookupResult: Awaited<ReturnType<ReviewerShelfMetadataLookup>> | undefined;
          try {
            lookupResult = await lookupMetadata(record.isbn13);
          } catch { /* Provider enrichment is optional; package provenance is not. */ }
          if (lookupResult?.status === "ok" && "metadata" in lookupResult) {
            if (nativeContext === undefined) enrichment = lookupResult.metadata;
            else {
              reviewerEnrichment = snapshotOpenBdMetadata(lookupResult.metadata);
              if (reviewerEnrichment.kind === "openbd") enrichment = reviewerEnrichment.metadata;
            }
          }
        }
        const candidateResult = await createReviewerReconciliationCandidate(record, enrichment);
        if (candidateResult.kind === "pending") {
          if (recoveringThisRecord) {
            throw new ShelfWriteCoordinationError(
              "shelf-write-recovery-state-unavailable",
              "An interrupted Reviewer write cannot be rebuilt from its approved source record.",
              requestId
            );
          }
          if (prior !== undefined) conflicts += 1;
          else pending.push(candidateResult);
          continue records;
        }
        const candidate = candidateResult;
        if (prior !== undefined && !recoveringThisRecord && journal?.state !== "staged") {
          const context = updateContext(journal, requestId);
          const correction = await applyReviewerCorrection(candidate, prior, context);
          if (correction === "conflict") { conflicts += 1; continue records; }
          if (correction === "corrected") corrected.add(candidate.reviewerAnnotationId);
          const outcome = await applyProvenanceSupplement(candidate, prior, context);
          if (outcome === "supplemented") { supplemented += 1; continue records; }
          if (outcome === "unchanged") { unchanged += 1; continue records; }
          if (outcome === "conflict") { conflicts += 1; continue records; }
          if (outcome === "supplement-conflict") { conflicts += 1; supplementConflicts += 1; continue records; }
          // An applied provisional or corrected record no longer matches the journal of its original
          // write, so an unchanged re-sync is answered from the Shelf file itself.
          if (prior.length === 1
            && prior[0]!.version === REVIEWER_SHELF_PROVENANCE_VERSION
            && prior[0]!.digest === candidate.digest
            && (prior[0]!.corrected === true
              || (isProvisionalMark(prior[0]!.provenance) && candidate.stableDigest !== undefined))
            && (journal === undefined || journal.state === "committed")) {
            if (!corrected.has(candidate.reviewerAnnotationId)) unchanged += 1;
            continue records;
          }
        }
        if (prior !== undefined && journal === undefined) {
          if (prior.length === 1 && prior[0].version === REVIEWER_SHELF_PROVENANCE_VERSION && prior[0].digest === candidate.digest) unchanged += 1;
          else conflicts += 1;
          continue records;
        }

        if (nativeContext === undefined || requestId === undefined) {
          if (prior !== undefined) {
            if (prior.length === 1 && prior[0].version === REVIEWER_SHELF_PROVENANCE_VERSION && prior[0].digest === candidate.digest) unchanged += 1;
            else conflicts += 1;
            continue records;
          }
          const match = matchShelfBook(candidate, books);
          if (match.kind === "conflict") { conflicts += 1; continue records; }
          const prepared = await prepareBookAndFiles(root, candidate, match.kind === "match" ? match.book : undefined, format);
          if (prepared === null) { conflicts += 1; continue records; }
          let assetConflict = false;
          for (const asset of prepared.assets) {
            const target = path.resolve(root, ...asset.relativePath.split("/"));
            if (!await ensureShelfDirectory(root, path.dirname(target))) { assetConflict = true; break; }
            if (await publishShelfFileNoReplace(target, Buffer.from(asset.bytes)) === "conflict") { assetConflict = true; break; }
          }
          if (assetConflict) { conflicts += 1; continue records; }
          if (match.kind === "new") {
            const target = path.join(booksDirectory, shelfBookFilename(prepared.book));
            const state = await publishShelfFileNoReplace(target, Buffer.from(serializeShelfRecord(prepared.book), "utf8"));
            if (state === "conflict") { conflicts += 1; continue records; }
            books.push(prepared.book);
          }
          const output = await materializeReviewerReconciliationCandidate(candidate, prepared.book, prepared.files);
          if (output.kind === "pending") { pending.push(output); continue records; }
          const annotationTarget = path.join(annotationsDirectory, shelfRecordFilename(output.annotation.id));
          const state = await publishShelfFileNoReplace(annotationTarget, Buffer.from(serializeShelfRecord(output.annotation), "utf8"));
          if (state === "conflict") { conflicts += 1; continue records; }
          const entries = aliases.get(candidate.reviewerAnnotationId) ?? [];
          entries.push({ digest: candidate.digest });
          aliases.set(candidate.reviewerAnnotationId, entries);
          if (state === "same") unchanged += 1;
          else materialized += 1;
          continue records;
        }

        if (journal?.state === "aborted") {
          if (recoveringThisRecord) {
            throw new ShelfWriteCoordinationError("shelf-write-recovery-state-unavailable", "An interrupted Reviewer request has an aborted journal record.", requestId);
          }
          conflicts += 1;
          continue records;
        }
        if (prior !== undefined
          && (prior.length !== 1
            || prior[0].version !== REVIEWER_SHELF_PROVENANCE_VERSION
            || prior[0].digest !== candidate.digest)) {
          if (recoveringThisRecord) {
            throw new ShelfWriteCoordinationError("shelf-write-request-mismatch", "The staged Reviewer Annotation no longer matches its approved source record.", requestId);
          }
          conflicts += 1;
          continue records;
        }

        let plannedCandidate = candidate;
        let selectedBook: ShelfBookV04 | undefined;
        let bookReused = false;
        if (journal !== undefined) {
          plannedCandidate = Object.freeze({ ...candidate, bookId: journal.bookId });
          const match = matchShelfBook(plannedCandidate, books);
          if (match.kind === "conflict"
            || (match.kind === "match" && match.book.id !== journal.bookId)
            || (journal.bookReused && (match.kind !== "match" || match.book.id !== journal.bookId))) {
            if (recoveringThisRecord) {
              throw new ShelfWriteCoordinationError("shelf-write-recovery-state-unavailable", "The staged Reviewer Book can no longer be reconciled safely.", requestId);
            }
            conflicts += 1;
            continue records;
          }
          if (journal.bookReused) {
            selectedBook = match.kind === "match" ? match.book : undefined;
            bookReused = true;
          }
        } else {
          const match = matchShelfBook(candidate, books);
          if (match.kind === "conflict") { conflicts += 1; continue records; }
          selectedBook = match.kind === "match" ? match.book : undefined;
          bookReused = match.kind === "match";
        }

        const prepared = await prepareBookAndFiles(root, plannedCandidate, selectedBook, format);
        if (prepared === null) {
          if (recoveringThisRecord) {
            throw new ShelfWriteCoordinationError("shelf-write-recovery-state-unavailable", "The staged Reviewer source assets cannot be reconstructed safely.", requestId);
          }
          conflicts += 1;
          continue records;
        }
        const output = await materializeReviewerReconciliationCandidate(
          plannedCandidate,
          prepared.book,
          prepared.files,
          journal === undefined ? undefined : () => journal.annotationId
        );
        if (output.kind === "pending") {
          if (recoveringThisRecord) {
            throw new ShelfWriteCoordinationError("shelf-write-recovery-state-unavailable", "The staged Reviewer Annotation cannot be reconstructed safely.", requestId);
          }
          pending.push(output);
          continue records;
        }
        const plan: ShelfRecordWritePlan = Object.freeze({
          book: prepared.book,
          annotation: output.annotation,
          bookReused,
          assets: prepared.assets,
          reviewerEnrichment
        });
        const receipt = await commitShelfRecordTransaction({
          requestId,
          shelfRoot: root,
          expectedShelfId: nativeContext.coordination.expectedShelfId,
          coordinationRoot: nativeContext.coordination.coordinationRoot,
          processLabel: "desktop-main-reviewer",
          externalLock: nativeContext.section.lease,
          prepare: async (existing) => {
            if ((existing?.updatedAt ?? undefined) !== (journal?.updatedAt ?? undefined)
              || (existing?.requestDigest ?? undefined) !== (journal?.requestDigest ?? undefined)) {
              throw new ShelfWriteCoordinationError("shelf-write-request-mismatch", "The Reviewer journal changed while the native Shelf lock was held.", requestId);
            }
            return plan;
          },
          beforeMutation: async (id) => {
            recoveryFile = await writeShelfWriterRecoveryState({
              coordinationDirectory: nativeContext.section.layout.coordinationDirectory,
              requestId: id
            });
          },
          afterReceipt: async () => {
            if (recoveringThisRecord) interrupted.delete(requestId);
          }
        });
        if (!bookReused && !books.some((book) => book.id === prepared.book.id)) books.push(prepared.book);
        const entries = aliases.get(candidate.reviewerAnnotationId) ?? [];
        entries.push({ digest: candidate.digest, version: REVIEWER_SHELF_PROVENANCE_VERSION });
        aliases.set(candidate.reviewerAnnotationId, entries);
        if (prior !== undefined || receipt.state === "already-committed") unchanged += 1;
        else materialized += 1;
      } catch (error: unknown) {
        // The journal of an unfinished write was begun with either the derived or the supplemented
        // values; the other variant is tried when the first does not match it.
        if (variantIndex + 1 < variants.length && isVariantMismatch(error)) {
          firstVariantError ??= error;
          console.warn("MAGINALIA_REVIEWER_SUPPLEMENT_VARIANT_RETRY", {
            code: (error as ShelfWriteCoordinationError).code
          });
          continue;
        }
        if (firstVariantError !== undefined && error instanceof Error && error.cause === undefined) {
          error.cause = firstVariantError;
        }
        throw error;
      }
      continue records;
    }
  }
  if (interrupted.size > 0) {
    throw new ShelfWriteCoordinationError(
      "shelf-write-recovery-state-unavailable",
      "One or more interrupted Reviewer writes were not resumed.",
      [...interrupted].join(",")
    );
  }
  if (recoveryFile !== undefined && interrupted.size === 0) {
    await clearShelfWriterRecoveryState(recoveryFile);
  }
  return Object.freeze({
    materialized,
    unchanged,
    pending: Object.freeze(pending),
    conflicts,
    supplemented,
    supplementConflicts,
    corrected: corrected.size
  });
}

// The Desktop single-instance main process serializes Shelf writes so a manual
// retry and an approval-triggered retry cannot create duplicate aliases.
let writeQueue: Promise<void> = Promise.resolve();

/**
 * Main-process-only coordination resolved from the saved Shelf binding. Product
 * Reviewer synchronization supplies it; if native mutex loading fails, the write
 * fails instead of falling back to a JavaScript file lease.
 */
export interface ReviewerShelfWriteCoordination {
  readonly coordinationRoot: string;
  /** Stable Shelf UUID from the folder marker (D068). */
  readonly expectedShelfId: string;
  readonly acquireTimeoutMs?: number;
}

export function materializeReviewerRecords(
  shelfRoot: string,
  records: readonly ApprovedReviewerRecord[],
  lookupMetadata: ReviewerShelfMetadataLookup,
  coordination?: ReviewerShelfWriteCoordination
): Promise<MaterializationResult> {
  const result = writeQueue.then(async () => {
    if (coordination === undefined) return materializeUnlocked(shelfRoot, records, lookupMetadata);
    const recoverableRequestIds = records
      .filter((record) => typeof record.annotationId === "string")
      .map((record) => reviewerRequestId(record.annotationId));
    return withNativeShelfWriteSection(
      {
        shelfRoot,
        expectedShelfId: coordination.expectedShelfId,
        coordinationRoot: coordination.coordinationRoot
      },
      recoverableRequestIds,
      {
        ...(coordination.acquireTimeoutMs === undefined ? {} : { acquireTimeoutMs: coordination.acquireTimeoutMs })
      },
      (section) => materializeUnlocked(shelfRoot, records, lookupMetadata, { coordination, section })
    );
  });
  writeQueue = result.then(() => undefined, () => undefined);
  return result;
}
