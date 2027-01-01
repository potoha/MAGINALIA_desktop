# Bug Fix: Name the oversized file and stop with NEEDS_REVIEW

- **Slug**: sync-30-large-file-stays-pending
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Remediation A (Product Owner, 2027-01-01). The 16 MiB per-file limit stays. An oversized file is NEEDS_REVIEW (`file-too-large`), named, with advice to move it. The total-size and file-count limits are NEEDS_REVIEW without a file name. A folder that cannot be compared with History counts as unsent.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/repository-filesystem.ts`, `repository-local-history.ts` | modified | `oversize` on `limits-exceeded` for size, total and count; `paths` for a single file |
| `apps/desktop/src/sync/sync-orchestrator.ts`, `sync-setup.ts` | modified | NEEDS_REVIEW; setup creates nothing |
| `apps/desktop/src/sync/sync-messages.ts` | modified | `file-too-large` sentence says what to do |
| `apps/desktop/src/features/backup-sync/main/backup-sync-main.ts` | modified | setup message; `unsent: true` when the comparison fails |
| `backup-sync-main.test.ts`, `sync-orchestrator.test.ts` | added tests | setup with History creates nothing; total and count limits |
| `specs/git-sync.md`, `manual/12-trouble.md`, `specs/002-spec-code-traceability/*` | modified | real limits; 50 MiB warning and 100 MiB dropped as user-facing acceptance |

## Tests Added or Updated

- The three reproduction tests (unchanged, now pass).
- "creates nothing when History exists and .gitignore needs no new line" (new).
- "the %s limit is NEEDS_REVIEW, not a retry, and blames no single file" (new, total size and file count).

## Local Verification

- See test.md.

## Deviations from Assessment

- None. The 100 MiB check and 50 MiB warning code in `scanOutgoing` is kept as a second line of defence.

## Follow-ups

- Path length, depth and entry-count limits still give PENDING (findings.md).
- The local "record a version" command still shows a generic message without the file name.
