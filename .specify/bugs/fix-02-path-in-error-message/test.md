# Bug Verification: full path shown in an export error message

- **Slug**: fix-02-path-in-error-message
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The path no longer appears and existing Japanese messages still pass. No regression found.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix) | existing "uncommon error on a Japanese path" test | pass | |
| New test | absolute forms dropped, relative path kept | pass | |
| Regression suite | `npm test --workspace @maginalia/desktop -- spec-command-coverage citation-uses export-error-message export-controller` | pass | 72 passed, exit 0 |
| Type-check | `npm run typecheck` | pass | exit 0 |

## Residual Risks

- A real export failure in the app: NOT VERIFIED.
- The path check is a pattern; an unusual path form could pass.

## Recommendation

Close the bug.
