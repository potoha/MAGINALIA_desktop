import type { ReviewerShelfSyncResult } from "./reviewer-shelf-sync";

export type ReviewerPrivateShelfSynchronizer = (root: string) => Promise<ReviewerShelfSyncResult>;

export interface ConfiguredPrivateShelfBoundary {
  getActive(owner: object): Promise<{ readonly kind: "private-shelf"; readonly canonicalRoot: string } | { readonly kind: "error" }>;
  reload(owner: object): Promise<unknown>;
}

/** Materialize all currently approved records using the configured registry and reload only after writes. */
export async function materializeApprovedReviewerRecords(
  owner: object,
  configuredShelf: ConfiguredPrivateShelfBoundary,
  synchronize: ReviewerPrivateShelfSynchronizer
): Promise<ReviewerShelfSyncResult | null> {
  const active = await configuredShelf.getActive(owner);
  if (active.kind !== "private-shelf") return null;
  const result = await synchronize(active.canonicalRoot);
  // Reload for unchanged aliases too: a prior retry may have committed the
  // durable files but failed before LibraryService refreshed its snapshot.
  if (result.kind === "completed" && (result.materialized > 0 || result.unchanged > 0 || (result.supplemented ?? 0) > 0
    || (result.corrected ?? 0) > 0)) {
    await configuredShelf.reload(owner);
  }
  return result;
}

export interface ReviewerApprovalMaterializationLog {
  readonly level: "info" | "warn" | "error";
  readonly code: string;
  /** JSON-serializable and free of quote text, paths, titles, ISBNs and full annotation ids. */
  readonly detail: Readonly<Record<string, unknown>>;
}

const SAFE_CODE = /^[A-Z0-9_-]{1,40}$/i;
/** Most distinct pending codes included in one log line. */
export const MAX_LOGGED_PENDING_CODES = 20;

/** Only short code-like tokens are logged; anything else could carry text or paths. */
function safeCode(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_CODE.test(value) ? value : undefined;
}

/** Count pending records per code, capped to a bounded number of distinct codes. */
function countPendingCodes(
  records: readonly { readonly code: unknown }[],
): { readonly pendingCodes: Record<string, number>; readonly pendingCodesOmitted?: number } {
  const counts = new Map<string, number>();
  for (const record of records) {
    const code = safeCode(record.code) ?? "other";
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const entries = [...counts.entries()];
  const pendingCodes = Object.fromEntries(entries.slice(0, MAX_LOGGED_PENDING_CODES));
  return entries.length > MAX_LOGGED_PENDING_CODES
    ? { pendingCodes, pendingCodesOmitted: entries.length - MAX_LOGGED_PENDING_CODES }
    : { pendingCodes };
}

function annotationPrefix(annotationId: string): string {
  return annotationId.slice(0, 8);
}

/** Summarize a sync outcome (or "no active Private Shelf" when null) for the main-process log. */
export function describeReviewerApprovalMaterialization(
  annotationId: string,
  result: ReviewerShelfSyncResult | null,
): ReviewerApprovalMaterializationLog {
  const annotation = annotationPrefix(annotationId);
  if (result === null) {
    return { level: "warn", code: "MAGINALIA_REVIEWER_APPROVAL_NO_ACTIVE_SHELF", detail: { annotation } };
  }
  const needsAttention = result.kind !== "completed" || result.pending > 0 || result.conflicts > 0 || result.failed > 0;
  return {
    level: needsAttention ? "warn" : "info",
    code: "MAGINALIA_REVIEWER_APPROVAL_MATERIALIZED",
    detail: {
      annotation,
      kind: result.kind,
      ...(safeCode(result.error?.code) === undefined ? {} : { errorCode: result.error?.code }),
      materialized: result.materialized,
      unchanged: result.unchanged,
      ...((result.supplemented ?? 0) > 0 ? { supplemented: result.supplemented } : {}),
      ...((result.supplementConflicts ?? 0) > 0 ? { supplementConflicts: result.supplementConflicts } : {}),
      ...((result.corrected ?? 0) > 0 ? { corrected: result.corrected } : {}),
      conflicts: result.conflicts,
      failed: result.failed,
      pending: result.pending,
      ...countPendingCodes(result.pendingRecords),
    },
  };
}

/** Summarize a thrown error by name and code only: messages may carry machine-local paths. */
export function describeReviewerApprovalMaterializationFailure(
  annotationId: string,
  error: unknown,
): ReviewerApprovalMaterializationLog {
  const code = error !== null && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return {
    level: "error",
    code: "MAGINALIA_REVIEWER_APPROVAL_MATERIALIZATION_FAILED",
    detail: {
      annotation: annotationPrefix(annotationId),
      errorName: error instanceof Error ? error.name : typeof error,
      ...(safeCode(code) === undefined ? {} : { errorCode: code }),
    },
  };
}
