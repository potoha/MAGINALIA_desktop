# Bug Fix: full path shown in an export error message

- **Slug**: fix-02-path-in-error-message
- **Fixed**: 2026-12-31
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

A Japanese message is kept only when it holds no absolute path.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/export-error-message.ts` | modified | `ABSOLUTE_PATH` check in `isUserFacing` |
| `apps/desktop/src/export-error-message.test.ts` | added test | |
| `specs/citation-uses.md`, `specs/002-spec-code-traceability/findings.md` | modified | note removed, finding marked fixed |

## Tests Added or Updated

- `export-error-message.test.ts`: "drops a Japanese message that holds an absolute path and keeps one with a Project-relative path"

## Local Verification

- `npm test --workspace @maginalia/desktop -- spec-command-coverage citation-uses export-error-message export-controller`: 72 passed, exit 0.
- `npm run typecheck`: exit 0.

## Deviations from Assessment

None.

## Follow-ups

- None.
