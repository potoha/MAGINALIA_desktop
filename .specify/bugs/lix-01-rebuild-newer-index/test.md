# Bug Verification: Rebuild as the first action overwrites an index from a newer build

- **Slug**: lix-01-rebuild-newer-index
- **Tested**: 2027-01-01
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The test that reproduced the bug failed before the change and passes now.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | `npx vitest run src/features/library-index/library-index.test.ts` | pass | failed before the change; only the ISBN test (separate bug) still fails |

## Residual Risks

- A corrupt file met by a first rebuild is now set aside too (same rule as a search).
- Two app builds running at once: NOT VERIFIED.

## Recommendation

Close the bug. Full-suite results for this batch are in specs/002-spec-code-traceability/handoff.md.
