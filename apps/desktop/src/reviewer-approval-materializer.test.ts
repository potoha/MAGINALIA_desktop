// 仕様: REV-34
import { describe, expect, it, vi } from "vitest";
import type { ReviewerShelfSyncResult } from "./reviewer-shelf-sync";
import {
  describeReviewerApprovalMaterialization,
  describeReviewerApprovalMaterializationFailure,
  MAX_LOGGED_PENDING_CODES,
  materializeApprovedReviewerRecords,
} from "./reviewer-approval-materializer";

function completed(materialized: number, unchanged = 0): ReviewerShelfSyncResult {
  return {
    kind: "completed",
    materialized,
    unchanged,
    pending: 0,
    pendingRecords: [],
    conflicts: 0,
    failed: 0
  };
}

describe("approval-triggered Private Shelf materialization", () => {
  it("uses the configured registry root and reloads immediately after writes", async () => {
    const owner = {};
    const configuredShelf = {
      getActive: vi.fn(async () => ({ kind: "private-shelf" as const, canonicalRoot: "D:/private-shelf" })),
      reload: vi.fn(async () => ({ kind: "opened" as const }))
    };
    const synchronize = vi.fn(async () => completed(1));

    await expect(materializeApprovedReviewerRecords(owner, configuredShelf, synchronize)).resolves.toEqual(completed(1));

    expect(synchronize).toHaveBeenCalledWith("D:/private-shelf");
    expect(configuredShelf.reload).toHaveBeenCalledWith(owner);
  });

  it("reloads when a retry finds an already-written alias", async () => {
    const owner = {};
    const configuredShelf = {
      getActive: vi.fn(async () => ({ kind: "private-shelf" as const, canonicalRoot: "D:/private-shelf" })),
      reload: vi.fn(async () => ({ kind: "opened" as const }))
    };
    const synchronize = vi.fn(async () => completed(0, 1));

    await expect(materializeApprovedReviewerRecords(owner, configuredShelf, synchronize)).resolves.toEqual(completed(0, 1));

    expect(configuredShelf.reload).toHaveBeenCalledWith(owner);
  });

  it("preserves approval and leaves retryable records alone when no durable write occurred", async () => {
    const owner = {};
    const configuredShelf = {
      getActive: vi.fn(async () => ({ kind: "private-shelf" as const, canonicalRoot: "D:/private-shelf" })),
      reload: vi.fn(async () => ({ kind: "opened" as const }))
    };
    const pending: ReviewerShelfSyncResult = {
      ...completed(0),
      pending: 1,
      pendingRecords: [{ kind: "pending", code: "canonical-source-unavailable" }]
    };
    const synchronize = vi.fn(async () => pending);

    await expect(materializeApprovedReviewerRecords(owner, configuredShelf, synchronize)).resolves.toEqual(pending);

    expect(configuredShelf.reload).not.toHaveBeenCalled();
  });

  it("does not select a filesystem destination when the registry has no active Private Shelf", async () => {
    const configuredShelf = {
      getActive: vi.fn(async () => ({ kind: "error" as const, code: "invalid-library-config" as const, message: "unconfigured" })),
      reload: vi.fn()
    };
    const synchronize = vi.fn(async () => completed(1));

    await expect(materializeApprovedReviewerRecords({}, configuredShelf, synchronize)).resolves.toBeNull();

    expect(synchronize).not.toHaveBeenCalled();
    expect(configuredShelf.reload).not.toHaveBeenCalled();
  });
});

describe("approval materialization diagnostics", () => {
  const ANNOTATION_ID = "123e4567-e89b-42d3-a456-426614174000";

  it("logs counts, error code and pending codes with only an 8-character annotation prefix", () => {
    const result: ReviewerShelfSyncResult = {
      kind: "completed",
      materialized: 1,
      unchanged: 2,
      pending: 1,
      pendingRecords: [{
        kind: "pending",
        code: "canonical-source-unavailable",
        reviewerAnnotationId: ANNOTATION_ID,
        pageLabel: "12",
      }],
      conflicts: 3,
      failed: 4,
    };
    const entry = describeReviewerApprovalMaterialization(ANNOTATION_ID, result);
    expect(entry.level).toBe("warn");
    expect(entry.detail).toEqual({
      annotation: "123e4567",
      kind: "completed",
      materialized: 1,
      unchanged: 2,
      conflicts: 3,
      failed: 4,
      pending: 1,
      pendingCodes: { "canonical-source-unavailable": 1 },
    });
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain(ANNOTATION_ID);
    expect(serialized).not.toContain("pageLabel");
  });

  it("reports a sync-wide Reviewer error code and a clean completion at info level", () => {
    const failed = describeReviewerApprovalMaterialization(ANNOTATION_ID, {
      ...completed(0),
      kind: "error",
      error: { code: "reviewer-unavailable", message: "http://127.0.0.1:1234 secret" },
    });
    expect(failed.level).toBe("warn");
    expect(failed.detail).toMatchObject({ kind: "error", errorCode: "reviewer-unavailable" });
    expect(JSON.stringify(failed)).not.toContain("secret");

    expect(describeReviewerApprovalMaterialization(ANNOTATION_ID, completed(1)).level).toBe("info");
  });

  it("aggregates pending codes as counts and caps the number of distinct codes", () => {
    const pendingRecords = [
      ...Array.from({ length: MAX_LOGGED_PENDING_CODES + 5 }, (_, index) => ({
        kind: "pending" as const,
        code: `code-${index}` as never,
      })),
      { kind: "pending" as const, code: "code-0" as never },
      { kind: "pending" as const, code: "code-0" as never },
    ];
    const entry = describeReviewerApprovalMaterialization(ANNOTATION_ID, {
      ...completed(0),
      pending: pendingRecords.length,
      pendingRecords,
    });
    const codes = entry.detail.pendingCodes as Record<string, number>;
    expect(Object.keys(codes)).toHaveLength(MAX_LOGGED_PENDING_CODES);
    expect(codes["code-0"]).toBe(3);
    expect(codes["code-1"]).toBe(1);
    expect(entry.detail.pendingCodesOmitted).toBe(5);
    expect(entry.detail.pending).toBe(pendingRecords.length);
  });

  it("logs only code-like tokens: unsafe pending codes are bucketed and unsafe error codes are omitted", () => {
    const unsafe = "C:/Research/Private Shelf/secret.json";
    const entry = describeReviewerApprovalMaterialization(ANNOTATION_ID, {
      ...completed(0),
      kind: "error",
      pending: 1,
      pendingRecords: [{ kind: "pending", code: unsafe as never }],
      error: { code: unsafe as never, message: "m" },
    });
    expect(entry.detail.pendingCodes).toEqual({ other: 1 });
    expect(entry.detail).not.toHaveProperty("errorCode");
    expect(JSON.stringify(entry)).not.toContain("secret");

    const tooLong = Object.assign(new Error("x"), { code: "E".repeat(41) });
    expect(describeReviewerApprovalMaterializationFailure(ANNOTATION_ID, tooLong).detail).not.toHaveProperty("errorCode");
    const numeric = Object.assign(new Error("x"), { code: 13 });
    expect(describeReviewerApprovalMaterializationFailure(ANNOTATION_ID, numeric).detail).not.toHaveProperty("errorCode");
    const spaced = Object.assign(new Error("x"), { code: "has space" });
    expect(describeReviewerApprovalMaterializationFailure(ANNOTATION_ID, spaced).detail).not.toHaveProperty("errorCode");
    const fine = Object.assign(new Error("x"), { code: "ERR_X-1" });
    expect(describeReviewerApprovalMaterializationFailure(ANNOTATION_ID, fine).detail).toMatchObject({ errorCode: "ERR_X-1" });
  });

  it("logs the missing active Private Shelf instead of staying silent", () => {
    expect(describeReviewerApprovalMaterialization(ANNOTATION_ID, null)).toEqual({
      level: "warn",
      code: "MAGINALIA_REVIEWER_APPROVAL_NO_ACTIVE_SHELF",
      detail: { annotation: "123e4567" },
    });
  });

  it("logs a thrown error by name and code only, never its message", () => {
    const error = Object.assign(new Error("EACCES D:\\Research\\Private Shelf\\secret.json"), { code: "EACCES" });
    const entry = describeReviewerApprovalMaterializationFailure(ANNOTATION_ID, error);
    expect(entry).toEqual({
      level: "error",
      code: "MAGINALIA_REVIEWER_APPROVAL_MATERIALIZATION_FAILED",
      detail: { annotation: "123e4567", errorName: "Error", errorCode: "EACCES" },
    });
    expect(JSON.stringify(entry)).not.toContain("Private Shelf");
    expect(describeReviewerApprovalMaterializationFailure(ANNOTATION_ID, "boom").detail)
      .toEqual({ annotation: "123e4567", errorName: "string" });
  });
});

describe("approval log codes and levels (REV-34)", () => {
  const ANNOTATION_ID = "123e4567-e89b-42d3-a456-426614174000";
  const clean: ReviewerShelfSyncResult = {
    kind: "completed", materialized: 1, unchanged: 0, pending: 0, pendingRecords: [], conflicts: 0, failed: 0,
  };

  it("uses the MATERIALIZED code and warns when anything is left to check", () => {
    const info = describeReviewerApprovalMaterialization(ANNOTATION_ID, clean);
    expect([info.code, info.level]).toEqual(["MAGINALIA_REVIEWER_APPROVAL_MATERIALIZED", "info"]);
    for (const left of [{ pending: 1 }, { conflicts: 1 }, { failed: 1 }, { kind: "error" as const }]) {
      expect(describeReviewerApprovalMaterialization(ANNOTATION_ID, { ...clean, ...left }).level).toBe("warn");
    }
    expect(MAX_LOGGED_PENDING_CODES).toBe(20);
  });
});
