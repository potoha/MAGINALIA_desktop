# Bug Verification: A changed ISBN (and other indexed fields) on the Shelf is not noticed

- **Slug**: lix-08-shelf-fingerprint
- **Tested**: 2027-01-01
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The test that reproduced the bug failed before the change and passes now.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | `npx vitest run src/features/library-index/` | pass | both tests failed before the change; all pass |

## Residual Risks

- The fingerprint format changed, so an existing cache is rebuilt once on the first search.
- Detection on a real Windows Shelf: NOT VERIFIED.

## Recommendation

Close the bug. Full-suite results for this batch are in specs/002-spec-code-traceability/handoff.md.
