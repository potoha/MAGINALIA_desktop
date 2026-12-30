# Bug Verification: a Project outside every Research Table cannot be opened once a Research Table exists

- **Slug**: open-unlinked-project
- **Tested**: 2026-12-28
- **Assessment**: ./assessment.md
- **Fix**: ./fix.md
- **Result**: verified

## Summary

The bug reproduces in real Electron (Linux) without the fix and no longer does with it.

## Checks Performed

| Check | Command / Action | Result | Notes |
|-------|------------------|--------|-------|
| Reproduction (before the fix) | `node test/open-unlinked-project-smoke.mjs` | fail | 4 of 6 checks |
| Reproduction (post-fix) | same | pass | 6 of 6 checks |
| Regression suite | `npm test` | pass | 2,748 passed, 71 skipped |
| Related smokes | tutorial, explorer, exo-natural-explorer | pass | |
| Lint / type-check | `npm run typecheck` | pass | |

## Residual Risks

- Windows and the native question box are NOT VERIFIED.

## Recommendation

Close after the Product Owner's check on Windows.
