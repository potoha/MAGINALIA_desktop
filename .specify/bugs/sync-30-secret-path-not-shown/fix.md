# Bug Fix: Name the file that holds a secret

- **Slug**: sync-30-secret-path-not-shown
- **Fixed**: 2027-01-01
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

Remediation A (Product Owner, 2027-01-01). The History capture reports the offending path; Sync now and destination setup return it as a finding. Setup creates and registers nothing when the first version cannot be recorded.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/repository-filesystem.ts` | modified | `RepositoryFilesystemError.paths`, set for `unsafe-secret` |
| `apps/desktop/src/repository-local-history.ts` | modified | same for the HEAD tree; carried through normalization |
| `apps/desktop/src/sync/sync-orchestrator.ts` | modified | `checkpointBlock`; findings of kind `secret`; logs a count only |
| `apps/desktop/src/sync/sync-setup.ts` | modified | new outcome `checkpoint-blocked`; the version is always recorded before anything is created |
| `apps/desktop/src/features/backup-sync/main/backup-sync-main.ts` | modified | setup message and findings |
| `apps/desktop/src/features/backup-sync/main/backup-sync-main.test.ts` | added test | path never reaches the log or the console |
| `specs/git-sync.md`, `specs/index.md`, `specs/002-spec-code-traceability/*` | modified | requirement and findings |

## Tests Added or Updated

- `backup-sync-main.test.ts` "Sync now names the file that holds a secret", "creating a destination names the file that holds a secret" (unchanged, now pass).
- "the named path never reaches the log" (new).

## Local Verification

- See test.md.

## Deviations from Assessment

- `unsafe-path` (symbolic or hard link) is still described as a secret: changing it needs a new review cause. Recorded in findings.md.

## Follow-ups

- Recovery for a secret committed by another Git tool (separate task; out of scope).
