# Bug Fix: cursor placed on a non-citation after the document changed

- **Slug**: cit-02-stale-citation-position
- **Fixed**: 2026-12-31
- **Assessment**: ./assessment.md
- **Status**: applied

## Summary

`reveal` now searches for the marker text as it was when the list was made.

## Changes

| File | Change | Notes |
|------|--------|-------|
| `apps/desktop/src/features/citation-uses/renderer/register.ts` | modified | `reveal` takes the listed documents; no re-read |
| `specs/citation-uses.md`, `specs/002-spec-code-traceability/findings.md` | modified | note removed, finding marked fixed |

## Tests Added or Updated

- None. The existing two failing tests in `register.test.ts` cover the bug.

## Local Verification

- `npm test --workspace @maginalia/desktop -- spec-command-coverage citation-uses`: 46 passed, exit 0.
- `npm run typecheck`: exit 0.

## Deviations from Assessment

None.

## Follow-ups

- None.
