# Bug Verification: cursor placed on a non-citation after the document changed

- **Slug**: cit-02-stale-citation-position
- **Tested**: 2026-12-31
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: partial

## Summary

The automated reproduction no longer fails and no regression was found. The real app was not exercised.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (post-fix, automated) | two tests in `register.test.ts` | pass | |
| Regression suite | `npm test --workspace @maginalia/desktop -- spec-command-coverage citation-uses` | pass | 46 passed, exit 0 |
| Type-check | `npm run typecheck` | pass | exit 0 |
| Real Electron | `smoke:citation-uses` | not-run | `playwright-core` not installed |

## Residual Risks

- Cursor placement in the real editor after an edit: NOT VERIFIED.

## Recommendation

Close after a real-app check.
