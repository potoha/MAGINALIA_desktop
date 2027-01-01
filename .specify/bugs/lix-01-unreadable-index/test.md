# Bug Verification: An unreadable index file is overwritten instead of set aside

- **Slug**: lix-01-unreadable-index
- **Tested**: 2027-01-01
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The test that reproduced the bug failed before the change and passes now.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | `npx vitest run src/features/library-index/library-index.test.ts` | pass | both tests failed before the change; the two other known failures (rebuild-first, ISBN) are separate bugs |

## Residual Risks

- A real lock or permission on Windows: NOT VERIFIED (the failure is injected).

## Recommendation

Close the bug. Full-suite results for this batch are in specs/002-spec-code-traceability/handoff.md.

## Follow-up (2027-01-01)

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (pre-fix) | `npx vitest run src/features/library-index/library-index.test.ts`, 6 runs | fail in 3 of 6 | timing dependent |
| Post-fix | the same, 6 runs | pass | 40 passed in each |
